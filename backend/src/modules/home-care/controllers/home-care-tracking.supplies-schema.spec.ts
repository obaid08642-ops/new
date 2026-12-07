import fs from 'node:fs';
import path from 'node:path';
import mongoose, { Types } from 'mongoose';
import { MedicalSupplyRequestSchema as LocalSupplySchema } from '../schemas/medical-supply-request.schema';
import { MedicalSupplyRequestSchema as CentralSupplySchema } from '../../../schemas/home-care.schema';

// Regression for the submit-supplies-request 500s: HomeCareTrackingController
// injected @InjectModel(MedicalSupplyRequest.name), but HomeCareModule registered
// that token with the CENTRAL schema (required visit_report_id, items/status shape)
// while the controller writes the LOCAL booking-based shape (booking_id,
// requested_items, priority). Mongoose validation rejected every create → 500.
// The mocked-model controller spec could not see this; these cases validate the
// controller's real payload against the real schemas.
describe('supplies request model registration', () => {
  const payload = {
    booking_id: new Types.ObjectId(),
    nurse_id: new Types.ObjectId(),
    requested_items: [{ item_name: 'gauze', quantity: 2, unit: 'pcs' }],
    priority: 'NORMAL',
  };

  it('the controller payload VALIDATES against the local (booking) schema', async () => {
    const m = new mongoose.Mongoose();
    const Local = m.model('LocalSupplyUnderTest', LocalSupplySchema);
    await expect(new Local(payload).validate()).resolves.toBeUndefined();
  });

  it('the same payload is REJECTED by the central schema (the original 500 mechanism)', async () => {
    const m = new mongoose.Mongoose();
    const Central = m.model('CentralSupplyUnderTest', CentralSupplySchema);
    await expect(new Central(payload as any).validate()).rejects.toThrow(/visit_report_id/);
  });

  it('the module registers the BookingSupplyRequest token with the local schema, and the controller injects it', () => {
    const moduleSource = fs.readFileSync(path.resolve(__dirname, '..', 'home-care.module.ts'), 'utf8');
    expect(moduleSource).toContain("import { MedicalSupplyRequestSchema as BookingSupplyRequestSchema } from './schemas/medical-supply-request.schema'");
    expect(moduleSource).toContain("{ name: 'BookingSupplyRequest', schema: BookingSupplyRequestSchema }");
    // the central registration the service + repository rely on stays untouched
    expect(moduleSource).toContain("{ name: 'MedicalSupplyRequest', schema: MedicalSupplyRequestSchema }");

    const controllerSource = fs.readFileSync(path.resolve(__dirname, 'home-care-tracking.controller.ts'), 'utf8');
    expect(controllerSource).toContain("@InjectModel('BookingSupplyRequest')");
    expect(controllerSource).not.toContain('@InjectModel(MedicalSupplyRequest.name)');
  });
});
