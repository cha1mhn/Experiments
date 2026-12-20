export const money = (n, currency = 'GBP') =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: 0 })
    .format(n ?? 0);

export const signedMoney = (n, currency = 'GBP') =>
  `${n >= 0 ? '+' : '−'}${money(Math.abs(n ?? 0), currency)}`;

export const REASON_LABEL = {
  won: 'Closed won',
  lost: 'Lost',
  added: 'Added',
  slipped_out: 'Slipped out',
  slipped_within: 'Pushed later',
  pulled_in: 'Pulled in',
  advanced: 'Advanced',
  regressed: 'Regressed',
  grew: 'Grew',
  shrank: 'Shrank',
  unchanged: 'Unchanged',
};
