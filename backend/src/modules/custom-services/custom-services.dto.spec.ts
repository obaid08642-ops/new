import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateDto } from './custom-services.dto';
import { CustomServiceKind } from '../../schemas/custom-service.schema';

/** F-7: the DTO must match the service contract — kind (enum) + name_ar required, name_en optional, priority from the allowed set. */
describe('custom-services CreateDto (F-7)', () => {
  const errorsFor = async (body: any) => validate(plainToInstance(CreateDto, body));
  const fieldsOf = (errors: any[]) => errors.map((e) => e.property).sort();

  it('accepts exactly what the service requires (kind + name_ar, no name_en)', async () => {
    const errors = await errorsFor({ kind: Object.values(CustomServiceKind)[0], name_ar: 'طلب خدمة' });
    expect(errors).toEqual([]);
  });

  it('rejects a missing kind and a missing name_ar', async () => {
    expect(fieldsOf(await errorsFor({ name_en: 'x' }))).toEqual(['kind', 'name_ar']);
  });

  it('rejects a kind outside the enum', async () => {
    const errors = await errorsFor({ kind: 'not-a-kind', name_ar: 'طلب' });
    expect(fieldsOf(errors)).toEqual(['kind']);
  });

  it('rejects a priority outside the allowed set and accepts a valid one', async () => {
    const base = { kind: Object.values(CustomServiceKind)[0], name_ar: 'طلب' };
    expect(fieldsOf(await errorsFor({ ...base, priority: 'extreme' }))).toEqual(['priority']);
    expect(await errorsFor({ ...base, priority: 'urgent' })).toEqual([]);
  });
});
