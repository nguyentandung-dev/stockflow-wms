import { t } from '../../shared/i18n/locale'
import {LosslessNumber} from 'lossless-json'
import {positiveId,int64} from '../../shared/api/numbers'
import {ApiError} from '../../shared/api/client'
export type Account={id:string;username:string;status:string;lockedUntil:string|null}
export type Named={id:string;code:string;name:string}
export type Assignment={warehouseId:string;assignedBy:string;assignedAt:string}
function obj(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw new TypeError(t("Invalid administration response"));return value as Record<string,unknown>}
function str(value:unknown){if(typeof value!=='string')throw new TypeError(t("Invalid text"));return value}
function list<T>(value:unknown,decode:(v:unknown)=>T):T[]{if(!Array.isArray(value))throw new TypeError(t("Invalid list"));return value.map(decode)}
export function account(value:unknown):Account{const v=obj(value);const status=str(v.status);if(!['ACTIVE','INACTIVE','LOCKED'].includes(status))throw new TypeError();return {id:positiveId(v.id),username:str(v.username),status,lockedUntil:v.lockedUntil===null?null:str(v.lockedUntil)}}
export function named(value:unknown):Named{const v=obj(value);return {id:positiveId(v.id),code:str(v.code),name:str(v.name)}}
export const registry=(v:unknown)=>list(v,named)
export function userDetails(value:unknown){const v=obj(value);return {account:account(v.account),roles:registry(v.roles)}}
export function roleDetails(value:unknown){const v=obj(value);return {role:named(v.role),permissions:registry(v.permissions)}}
export function userPage(value:unknown){const v=obj(value);if(!(v.totalElements instanceof LosslessNumber)||!/^\d+$/.test(v.totalElements.value))throw new TypeError();return {rows:list(v.content,account),total:BigInt(v.totalElements.value)}}
export function assignments(value:unknown){return list(value,item=>{const v=obj(item);return {warehouseId:positiveId(v.warehouseId),assignedBy:positiveId(v.assignedBy),assignedAt:str(v.assignedAt)}})}
export function ids(values:string[],max:number){if(values.length>max||new Set(values).size!==values.length)throw new Error(t("Select distinct references within the supported limit."));return values.map(v=>{if(!/^[1-9][0-9]*$/.test(v))throw new Error(t("Use canonical positive identifiers."));return int64(v)})}
export function username(value:string){if(!value.trim()||value.length>80)throw new Error(t("Username must contain 1–80 characters."));return value}
export function password(value:string){if(value.length<12||value.length>72||!value.trim()||new TextEncoder().encode(value).length>72)throw new Error(t("Use at least 12 characters and at most 72 UTF-8 bytes."));return value}
export function adminError(error:unknown){if(error instanceof ApiError){if(error.status===409)return t("Conflict: the username may already exist, or the last active administrator or protected role must be retained. Reload and review.");if(error.status===403)return t("Authority was denied. Self-management, delegation and warehouse restrictions are enforced by the server.");if(error.status===400)return t("Review the account values, password length and distinct references.");if(error.status===404)return t("The account, role or active warehouse is unavailable.");if(error.status===401)return t("The session is no longer authorized.")}return t("The operation could not be confirmed. Reload authoritative details before another change.")}
export function editableRole(code:string,held:readonly string[]){return code!=='ADMIN'&&!held.includes(code)}
export function permissionAssignable(code:string,grants:readonly string[]){return !['WAREHOUSE_ACCESS_GLOBAL','STOCK_ADJUSTMENT_COST_WRITE'].includes(code)&&grants.includes(code)}
