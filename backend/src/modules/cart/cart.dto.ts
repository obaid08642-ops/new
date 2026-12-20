import { IsArray, IsBoolean, IsNumber, IsOptional, IsString, Matches } from 'class-validator';

export class AddContractItemDto {
  @IsOptional()
  @IsString()
  medicine_id?: string;


  @IsOptional()
  @IsString()
  manual_name?: string;


  @IsOptional()
  @IsNumber()
  quantity?: number;


}

export class UpdateContractItemDto {
  @IsOptional()
  @IsNumber()
  quantity?: number;

  @IsOptional()
  @IsNumber()
  qty?: number;


}

// F-6: the legacy AddDto (client-supplied price/name/meta for POST
// /cart/lines) is deleted with the route it served — see CartController.
// The contract path's AddContractItemDto above is the only way into the cart.

export class UpdDto {
  @IsOptional()
  @IsNumber()
  qty?: number;


}

export class ClrDto {
  @IsOptional()
  @IsString()
  kind?: string;

}

export class CheckoutDto {
  /** The patient ticked "I agree" to the refund policy shown before payment (a missing field is let through while the rollout is optional, an explicit false is refused; a missing field is 400 refund_policy_acceptance_required once REFUND_POLICY_ACCEPTANCE=required). */
  @IsOptional()
  @IsBoolean()
  refund_policy_accepted?: boolean;

  /** The hash of the refund policy the patient's screen showed (GET /refund-policy/summary); a table changed since then is refused with 409 refund_policy_changed. Optional: old clients do not send it. */
  @IsOptional()
  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  refund_policy_hash?: string;

  @IsOptional()
  @IsString()
  address_id?: string;


  @IsOptional()
  @IsString()
  payment_method_id?: string;


  @IsOptional()
  @IsString()
  coupon_code?: string;


  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  prescription_media_ids?: string[];

  // patient-web sends `cash: true` instead of payment_method_id; both mean the cash-only contract checkout.
  @IsOptional()
  @IsBoolean()
  cash?: boolean;

}
