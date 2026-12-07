import "server-only";
import {createHmac,timingSafeEqual} from "node:crypto";

type ResponseToken = {id:string; expires:number; transport:boolean; direct:boolean};

function signature(value:string) {
  const key = process.env.CLUB_CONVOCATION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Signature des convocations indisponible.");
  return createHmac("sha256",key).update("mybasket-club-convocation-v1:").update(value).digest();
}

export function createConvocationToken(id:string,transport:boolean,direct:boolean) {
  const payload = Buffer.from(JSON.stringify({id,transport,direct,expires:Date.now()+30*86400000})).toString("base64url");
  return `${payload}.${signature(payload).toString("base64url")}`;
}

export function verifyConvocationToken(token:string):ResponseToken|null {
  if (!/^[\w-]{12,500}\.[\w-]{43}$/.test(token)) return null;
  try {
    const [payload,mac] = token.split(".");
    const received = Buffer.from(mac,"base64url");
    const expected = signature(payload);
    if (received.length!==expected.length || !timingSafeEqual(received,expected)) return null;
    const value = JSON.parse(Buffer.from(payload,"base64url").toString("utf8")) as ResponseToken;
    return typeof value.id==="string" && value.expires>Date.now() ? value : null;
  } catch {return null;}
}
