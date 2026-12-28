export function percentiles(values) {
  const sorted=values.toSorted((a,b)=>a-b);
  const rank=p=>sorted[Math.ceil(p*sorted.length/100)-1];
  return {p50:rank(50),p95:rank(95),p99:rank(99)};
}
