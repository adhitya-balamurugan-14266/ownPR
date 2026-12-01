export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function emptyPlan() {
  return Object.fromEntries(WEEKDAYS.map(d => [d, { rest: false, exercises: [] }]));
}
