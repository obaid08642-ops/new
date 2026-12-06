import { PatientProfileSchema } from './patient-profile.schema';

describe('patient_profiles.user_id (D-6)', () => {
  it('is declared unique: it is the findOne key for profile/insurance reads across modules', () => {
    const indexes = PatientProfileSchema.indexes();
    expect(indexes).toContainEqual([{ user_id: 1 }, expect.objectContaining({ unique: true })]);
  });
});
