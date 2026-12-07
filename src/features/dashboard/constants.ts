// Upper bound on work orders returned for the metric-card details — keeps the
// payload bounded on an unusually busy tenure. Shared by the API (TOP n) and
// the UI (to say when a list was cut short).
export const WORK_ORDER_DETAIL_LIMIT = 500;
