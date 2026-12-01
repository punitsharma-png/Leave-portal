/** Context every template receives (never user input). */
export interface RenderContext {
  /** e.g. "LeaveApp" */
  brand: string;
  /** public web URL, no trailing slash */
  appBaseUrl: string;
  transport: 'gmail' | 'console';
  /** company time zone, for date-times such as an auto-approval deadline */
  timeZone: string;
  /** today in the company time zone (ISO date): years are shown only for other years */
  today: string;
}
