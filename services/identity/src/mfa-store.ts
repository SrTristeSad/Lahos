import type {PoolClient} from 'pg';

// Internal primitives only. Caller must hold the account row lock and execute
// verification, consumption and session issuance in the same transaction.
// Neither function issues a session or enables a factor.
export async function consumeTotpCounter(c:PoolClient,accountId:string,factorId:string,counter:bigint){
 if(counter<0n||counter>0x7fffffffffffffffn)return false;
 const result=await c.query(
  'UPDATE mfa_totp_factors SET last_counter=$3 WHERE account_id=$1 AND factor_id=$2 AND enabled_at IS NOT NULL AND last_counter<$3',
  [accountId,factorId,counter.toString()]
 );
 return result.rowCount===1;
}
export async function consumeRecoveryMac(c:PoolClient,accountId:string,factorId:string,mac:string){
 if(!/^[0-9a-f]{64}$/.test(mac))return false;
 const result=await c.query(
  'UPDATE mfa_recovery_codes r SET used_at=now() WHERE r.account_id=$1 AND r.factor_id=$2 AND r.code_mac=$3 AND r.used_at IS NULL AND EXISTS(SELECT 1 FROM mfa_totp_factors f WHERE f.account_id=r.account_id AND f.factor_id=r.factor_id AND f.enabled_at IS NOT NULL)',
  [accountId,factorId,mac]
 );
 return result.rowCount===1;
}
