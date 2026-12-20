import { Test, TestingModule } from '@nestjs/testing';
import { Reflector } from '@nestjs/core';
import { Controller, Get, Post } from '@nestjs/common';
import { AuditLogInterceptor, AUDITED_KEY, redactAuditBody, redactAuditValue } from './audit-log.interceptor';
import { getModelToken, InjectConnection } from '@nestjs/mongoose';
import { AuditService } from '../modules/security/security.module';
import { Connection } from 'mongoose';
import { of } from 'rxjs';
import { Public, Roles } from './auth.guard';
import { UserRole } from './enums';

describe('AuditLogInterceptor', () => {
  let interceptor: AuditLogInterceptor;
  let reflector: Reflector;
  let auditService: any;
  let connection: any;
  let mockModel: any;

  beforeEach(async () => {
    reflector = {
      get: jest.fn(),
    } as any;

    auditService = {
      write: jest.fn().mockResolvedValue(null),
    };

    mockModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn(),
      }),
    };

    connection = {
      model: jest.fn().mockReturnValue(mockModel),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditLogInterceptor,
        { provide: Reflector, useValue: reflector },
        { provide: AuditService, useValue: auditService },
        { provide: 'DatabaseConnection', useValue: connection }, // Mocked NestJS Mongoose connection token
      ],
    }).compile();

    interceptor = module.get<AuditLogInterceptor>(AuditLogInterceptor);
    // Manually override connection since InjectConnection token can be custom in NestJS testing
    (interceptor as any).connection = connection;
  });

  it('should pass through if AUDITED_KEY metadata is not present', async () => {
    reflector.get = jest.fn().mockReturnValue(null);
    const context: any = {
      switchToHttp: () => ({
        getRequest: () => ({ params: {}, headers: {} }),
        getResponse: () => ({}),
      }),
      getHandler: () => jest.fn(),
    };
    const next: any = {
      handle: jest.fn().mockReturnValue(of({ success: true })),
    };

    const result$ = await interceptor.intercept(context, next);
    await result$.toPromise();

    expect(next.handle).toHaveBeenCalled();
    expect(auditService.write).not.toHaveBeenCalled();
  });

  it('should diff changes and log to AuditService when metadata is present', async () => {
    reflector.get = jest.fn().mockReturnValue({
      model: 'JobPosting',
      idParam: 'id',
      action: 'job_posting_update',
    });

    const mockRequest = {
      params: { id: 'job1' },
      headers: { 'user-agent': 'Jest' },
      user: { id: 'u1', role: 'admin' },
      ip: '127.0.0.1',
      body: { title: 'New Title' },
    };

    const context: any = {
      switchToHttp: () => ({
        getRequest: () => mockRequest,
        getResponse: () => ({}),
      }),
      getHandler: () => jest.fn(),
    };

    const next: any = {
      handle: jest.fn().mockReturnValue(of({ id: 'job1' })),
    };

    // Before DB state
    mockModel.findOne.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue({ id: 'job1', title: 'Old Title', salary: '10k' }),
    });

    // After DB state
    mockModel.findOne.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue({ id: 'job1', title: 'New Title', salary: '10k' }),
    });

    const result$ = await interceptor.intercept(context, next);
    await result$.toPromise();

    expect(next.handle).toHaveBeenCalled();
    expect(auditService.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'job_posting_update',
        user_id: 'u1',
        role: 'admin',
        ip: '127.0.0.1',
        resource_kind: 'JobPosting',
        resource_id: 'job1',
        details: expect.objectContaining({
          diff: {
            title: { old: 'Old Title', new: 'New Title' },
          },
        }),
      })
    );
  });

  it('should redact credentials and national identifiers from audited payloads', async () => {
    reflector.get = jest.fn().mockReturnValue({
      model: 'User',
      idParam: 'id',
      action: 'user_update',
    });

    const mockRequest = {
      params: { id: 'u1' },
      headers: { 'user-agent': 'Jest' },
      user: { id: 'admin1', role: 'admin' },
      ip: '127.0.0.1',
      body: { display_name: 'New Name', password: 's3cret', national_id: '1234567890', otp: '999999' },
    };

    const context: any = {
      switchToHttp: () => ({
        getRequest: () => mockRequest,
        getResponse: () => ({}),
      }),
      getHandler: () => jest.fn(),
    };

    const next: any = {
      handle: jest.fn().mockReturnValue(of({ id: 'u1' })),
    };

    mockModel.findOne.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue({ id: 'u1', display_name: 'Old Name', national_id: '1234567890' }),
    });
    mockModel.findOne.mockReturnValueOnce({
      lean: jest.fn().mockResolvedValue({ id: 'u1', display_name: 'New Name', national_id: '0987654321' }),
    });

    const result$ = await interceptor.intercept(context, next);
    await result$.toPromise();

    const written = auditService.write.mock.calls[0][0];
    expect(written.details.request_body).toEqual({
      display_name: 'New Name',
      password: '[REDACTED]',
      national_id: '[REDACTED]',
      otp: '[REDACTED]',
    });
    expect(written.details.diff.national_id).toEqual({ old: '[REDACTED]', new: '[REDACTED]' });
    expect(written.details.diff.display_name).toEqual({ old: 'Old Name', new: 'New Name' });
  });

  it('should redact contact, name, address and medical keys from audited payloads (H-9)', () => {
    const body = {
      patient_phone: '+966500000000',
      contact_email: 'patient@example.test',
      full_name: 'Test Patient',
      home_address: 'King Fahd Road, Riyadh',
      diagnosis: 'Type 2 diabetes',
      medications: ['metformin'],
      allergies: 'penicillin',
      chief_complaint: 'chest pain',
      date_of_birth: '1990-01-01',
      insurance_number: 'INS-123',
      nested: { lab_result: 'HbA1c 7.2', vitals: { bp: '120/80' } },
      history: [{ symptom: 'fever' }],
    };
    const redacted = redactAuditBody(body);
    for (const key of ['patient_phone', 'contact_email', 'full_name', 'home_address', 'diagnosis', 'medications', 'allergies', 'chief_complaint', 'date_of_birth', 'insurance_number']) {
      expect(redacted[key]).toBe('[REDACTED]');
    }
    // Container keys are walked, not masked themselves; their PII children are.
    expect(redacted.nested).toEqual({ lab_result: '[REDACTED]', vitals: '[REDACTED]' });
    expect(redacted.history[0].symptom).toBe('[REDACTED]');
    // Descriptive, non-PII fields stay visible as change evidence (pinned by the spec above).
    expect(redactAuditValue({ display_name: 'New Name', title: 'T', status: 'active' })).toEqual({
      display_name: 'New Name',
      title: 'T',
      status: 'active',
    });
    // The {old,new} diff-pair shape is preserved with redacted values for the new keys too.
    expect(redactAuditValue({ diagnosis: { old: 'a', new: 'b' } })).toEqual({
      diagnosis: { old: '[REDACTED]', new: '[REDACTED]' },
    });
  });

  it('should cap oversized request bodies instead of persisting them', () => {
    expect(redactAuditBody({ blob: 'x'.repeat(20_000) })).toBe('[REDACTED]');
    expect(redactAuditValue({ nested: { api_key: 'k' } })).toEqual({ nested: { api_key: '[REDACTED]' } });
  });

  describe('default-on auditing for admin writes (FP-A-38)', () => {
    @Controller('admin/users')
    class DummyAdminUsersController {
      @Post(':id/suspend')
      suspend() { return null; }
      @Get(':id')
      getOne() { return null; }
    }

    @Controller('coupons')
    class DummyCouponsController {
      @Roles(UserRole.ADMIN)
      @Post()
      create() { return null; }
    }

    @Controller('admin/auth')
    class DummyAdminAuthController {
      @Public()
      @Post('login')
      login() { return null; }
    }

    @Controller('providers')
    class DummyProvidersController {
      @Roles(UserRole.DOCTOR)
      @Post(':id/documents')
      upload() { return null; }
    }

    const contextFor = (cls: any, handler: any, request: any): any => ({
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({}),
      }),
      getHandler: () => handler,
      getClass: () => cls,
    });

    const baseRequest = (over: Record<string, unknown> = {}): any => ({
      params: { id: 'u9' },
      headers: { 'user-agent': 'Jest' },
      user: { id: 'admin1', role: 'admin' },
      ip: '127.0.0.1',
      body: { reason: 'fraud review', contact_email: 'person@example.test' },
      ...over,
    });

    beforeEach(() => {
      reflector.get = jest.fn().mockReturnValue(null);
    });

    it('audits an /admin write with no @Audited metadata, with the body redacted', async () => {
      const next: any = { handle: jest.fn().mockReturnValue(of({ success: true })) };
      const result$ = await interceptor.intercept(
        contextFor(DummyAdminUsersController, DummyAdminUsersController.prototype.suspend, baseRequest()),
        next,
      );
      await result$.toPromise();

      expect(next.handle).toHaveBeenCalled();
      expect(auditService.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'admin_write',
          user_id: 'admin1',
          role: 'admin',
          resource_kind: '/admin/users/:id/suspend',
          resource_id: 'u9',
          details: expect.objectContaining({
            method: 'POST',
            route: '/admin/users/:id/suspend',
            request_body: { reason: 'fraud review', contact_email: '[REDACTED]' },
          }),
        }),
      );
    });

    it('audits an admin-role-only write outside the /admin prefix (compat mount)', async () => {
      const next: any = { handle: jest.fn().mockReturnValue(of({ success: true })) };
      const result$ = await interceptor.intercept(
        contextFor(DummyCouponsController, DummyCouponsController.prototype.create, baseRequest({ params: {} })),
        next,
      );
      await result$.toPromise();

      expect(auditService.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'admin_write', resource_kind: '/coupons' }),
      );
    });

    it('does not audit an /admin read', async () => {
      const next: any = { handle: jest.fn().mockReturnValue(of({ success: true })) };
      const result$ = await interceptor.intercept(
        contextFor(DummyAdminUsersController, DummyAdminUsersController.prototype.getOne, baseRequest()),
        next,
      );
      await result$.toPromise();

      expect(next.handle).toHaveBeenCalled();
      expect(auditService.write).not.toHaveBeenCalled();
    });

    it('does not audit a public /admin write', async () => {
      const next: any = { handle: jest.fn().mockReturnValue(of({ success: true })) };
      const result$ = await interceptor.intercept(
        contextFor(DummyAdminAuthController, DummyAdminAuthController.prototype.login, baseRequest({ user: undefined })),
        next,
      );
      await result$.toPromise();

      expect(next.handle).toHaveBeenCalled();
      expect(auditService.write).not.toHaveBeenCalled();
    });

    it('does not audit a non-admin write', async () => {
      const next: any = { handle: jest.fn().mockReturnValue(of({ success: true })) };
      const result$ = await interceptor.intercept(
        contextFor(DummyProvidersController, DummyProvidersController.prototype.upload, baseRequest({ user: { id: 'p1', role: 'doctor' } })),
        next,
      );
      await result$.toPromise();

      expect(next.handle).toHaveBeenCalled();
      expect(auditService.write).not.toHaveBeenCalled();
    });

    it('fails safe: an audit-store failure never blocks the request', async () => {
      auditService.write = jest.fn().mockRejectedValue(new Error('audit store down'));
      const next: any = { handle: jest.fn().mockReturnValue(of({ success: true })) };
      const result$ = await interceptor.intercept(
        contextFor(DummyAdminUsersController, DummyAdminUsersController.prototype.suspend, baseRequest()),
        next,
      );
      const res = await result$.toPromise();

      expect(res).toEqual({ success: true });
    });
  });

  it('should fail-safe and still complete request if DB queries throw an error', async () => {
    reflector.get = jest.fn().mockReturnValue({
      model: 'JobPosting',
    });

    const context: any = {
      switchToHttp: () => ({
        getRequest: () => ({ params: {}, headers: {} }),
        getResponse: () => ({}),
      }),
      getHandler: () => jest.fn(),
    };

    const next: any = {
      handle: jest.fn().mockReturnValue(of({ success: true })),
    };

    // Throw error on query
    mockModel.findOne.mockImplementation(() => {
      throw new Error('DB Offline');
    });

    const result$ = await interceptor.intercept(context, next);
    const res = await result$.toPromise();

    expect(next.handle).toHaveBeenCalled();
    expect(res).toEqual({ success: true });
  });
});
