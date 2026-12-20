import { Reflector } from '@nestjs/core';
import { CustomServicesController } from './custom-services.controller';
import { ROLES_KEY } from '../../common/auth.guard';
import { PERMISSIONS_KEY, Permission } from '../../common/permissions';
import { UserRole } from '../../common/enums';

// S4-1: GET /custom-services/admin/list enumerates every patient's
// custom-service requests (names, phones, doctor notes, prescription
// images). It must carry the same gate as its sibling write in this file
// (PATCH admin/:id/status): ADMIN role + ORDER_REASSIGN permission.
describe('CustomServicesController admin gates (S4-1)', () => {
  const reflector = new Reflector();

  it('gates admin/list with ADMIN role + ORDER_REASSIGN, exactly like the sibling PATCH', () => {
    const listRoles = reflector.get(ROLES_KEY, CustomServicesController.prototype.list);
    const listPerms = reflector.get(PERMISSIONS_KEY, CustomServicesController.prototype.list);
    const patchRoles = reflector.get(ROLES_KEY, CustomServicesController.prototype.updateStatus);
    const patchPerms = reflector.get(PERMISSIONS_KEY, CustomServicesController.prototype.updateStatus);
    expect(listRoles).toEqual([UserRole.ADMIN]);
    expect(listPerms).toEqual([Permission.ORDER_REASSIGN]);
    expect(listRoles).toEqual(patchRoles);
    expect(listPerms).toEqual(patchPerms);
  });
});
