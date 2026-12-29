const round2 = (n) => Math.round(n * 100) / 100;

export function monthlyEmi(principal, annualRatePct, months) {
  const r = annualRatePct / 12 / 100;
  if (r === 0) return principal / months;
  const f = Math.pow(1 + r, months);
  return (principal * r * f) / (f - 1);
}

// Amortisation schedule, accurate to the paisa. The last instalment absorbs
// the rounding difference so the principal repaid equals the loan amount.
export function buildSchedule(principal, annualRatePct, months) {
  const r = annualRatePct / 12 / 100;
  const emi = round2(monthlyEmi(principal, annualRatePct, months));
  let balance = principal;
  const rows = [];
  for (let i = 1; i <= months; i++) {
    const interest = round2(balance * r);
    const principalPart = i === months ? round2(balance) : round2(emi - interest);
    balance = round2(balance - principalPart);
    rows.push({ installmentNo: i, emi: i === months ? round2(principalPart + interest) : emi, interest, principal: principalPart, balance });
  }
  return { rows, emi };
}
