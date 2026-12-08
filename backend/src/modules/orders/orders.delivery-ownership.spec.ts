import { ForbiddenException } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { DeliveryState } from '../../common/enums';

// B5-M7: POST /orders/:id/delivery/update never received the actor — any DELIVERY-role
// caller could re-state and re-locate another driver's delivery. The service now requires
// the delivery's assigned driver (or an admin).
function setup(driverId: string | null = 'driver-1') {
  const order: any = { id: 'ord-1', patient_id: 'p-1', state: 'OUT_FOR_DELIVERY', items: [] };
  const delivery: any = driverId ? { order_id: 'ord-1', driver_id: driverId, state: 'ASSIGNED' } : null;
  const orderModel: any = { findOne: jest.fn(async () => order) };
  const delModel: any = {
    findOne: jest.fn(async () => delivery),
    findOneAndUpdate: jest.fn(async (_q: any, u: any) => { if (delivery) Object.assign(delivery, u.$set); return delivery; }),
  };
  const events = { emit: jest.fn() };
  const service = new OrdersService(orderModel, {} as any, delModel, {} as any, events as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
  return { service, delModel, delivery };
}

const driver1 = { id: 'driver-1', role: 'delivery' };
const driver2 = { id: 'driver-2', role: 'delivery' };
const admin = { id: 'adm-1', role: 'admin' };

describe('updateDelivery assignment check (B5-M7)', () => {
  it('the assigned driver updates state and location', async () => {
    const { service, delivery } = setup();
    const out: any = await service.updateDelivery('ord-1', DeliveryState.IN_TRANSIT, { lat: 24.7, lng: 46.7 }, driver1);
    expect(out.state).toBe(DeliveryState.IN_TRANSIT);
    expect(delivery.current_location).toEqual({ lat: 24.7, lng: 46.7 });
  });

  it('another driver is refused and nothing is written', async () => {
    const { service, delModel, delivery } = setup();
    await expect(service.updateDelivery('ord-1', DeliveryState.DELIVERED, undefined, driver2)).rejects.toThrow(ForbiddenException);
    expect(delModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(delivery.state).toBe('ASSIGNED');
  });

  it('an admin may update any delivery', async () => {
    const { service } = setup();
    await expect(service.updateDelivery('ord-1', DeliveryState.IN_TRANSIT, undefined, admin)).resolves.toMatchObject({ state: DeliveryState.IN_TRANSIT });
  });

  it('no actor at all is refused (fail-closed), as is a missing delivery row for a driver', async () => {
    const { service } = setup();
    await expect(service.updateDelivery('ord-1', DeliveryState.IN_TRANSIT)).rejects.toThrow(ForbiddenException);
    const noRow = setup(null);
    await expect(noRow.service.updateDelivery('ord-1', DeliveryState.IN_TRANSIT, undefined, driver1)).rejects.toThrow(ForbiddenException);
  });
});
