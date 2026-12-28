// A restored receipt has no message body. Never synthesize one for a retry.
export function receiptAction(status,{unknown,restored}) {
  if (status==="accepted" || status==="error") return status;
  if (status!=="missing" || unknown) return "hold";
  return restored?"error":"retry";
}
