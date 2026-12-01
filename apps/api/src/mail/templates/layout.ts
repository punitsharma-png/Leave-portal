/**
 * Shared email layout. HTML rules: table-based, ~600px wide, inline CSS, system fonts, no
 * flexbox, no images, a link styled as the button, and colours that stay readable when a client
 * inverts them for dark mode. Every dynamic value goes through escapeHtml (the helpers below do
 * it for you); never concatenate unescaped user text into HTML.
 */
import { escapeHtml, plain, safeUrl } from './escape';

export const BRAND_RED = '#DC2626';
const INK = '#111827';
const BODY = '#374151';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const FONT =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export interface DetailRow {
  label: string;
  value: string;
}

export interface Callout {
  tone: 'warning' | 'info' | 'danger';
  text: string;
}

export interface EmailBody {
  /** product name in the header, e.g. "LeaveApp" */
  brand: string;
  /** hidden preview line shown by inbox lists */
  preheader: string;
  heading: string;
  /** short paragraphs (plain text; escaped here) */
  paragraphs: string[];
  details?: DetailRow[];
  /** e.g. the approver's comment */
  quote?: { label: string; text: string } | null;
  callouts?: Callout[];
  /** extra table (plan segments): header + rows of plain text cells */
  table?: { caption: string; columns: string[]; rows: string[][] } | null;
  button?: { label: string; url: string } | null;
  footer: string;
}

const CALLOUT_COLOURS: Record<Callout['tone'], { bg: string; border: string; text: string }> = {
  warning: { bg: '#FEF3C7', border: '#D97706', text: '#92400E' },
  info: { bg: '#DBEAFE', border: '#2563EB', text: '#1E3A8A' },
  danger: { bg: '#FEE2E2', border: BRAND_RED, text: '#991B1B' },
};

function paragraph(text: string): string {
  return `<p style="margin:0 0 14px 0;font-family:${FONT};font-size:15px;line-height:22px;color:${BODY};">${escapeHtml(text)}</p>`;
}

function detailsTable(rows: DetailRow[]): string {
  const cells = rows
    .map(
      (r) =>
        `<tr><td style="padding:8px 12px 8px 0;font-family:${FONT};font-size:14px;line-height:20px;color:${MUTED};vertical-align:top;white-space:nowrap;">${escapeHtml(r.label)}</td>` +
        `<td style="padding:8px 0;font-family:${FONT};font-size:14px;line-height:20px;color:${INK};font-weight:600;vertical-align:top;">${escapeHtml(r.value)}</td></tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px 0;border-top:1px solid ${LINE};border-bottom:1px solid ${LINE};">${cells}</table>`;
}

function dataTable(t: NonNullable<EmailBody['table']>): string {
  const head = t.columns
    .map(
      (c) =>
        `<th align="left" scope="col" style="padding:8px 10px;font-family:${FONT};font-size:13px;color:${MUTED};font-weight:600;border-bottom:1px solid ${LINE};">${escapeHtml(c)}</th>`,
    )
    .join('');
  const body = t.rows
    .map(
      (row) =>
        `<tr>${row
          .map(
            (cell) =>
              `<td style="padding:8px 10px;font-family:${FONT};font-size:14px;line-height:20px;color:${INK};border-bottom:1px solid ${LINE};">${escapeHtml(cell)}</td>`,
          )
          .join('')}</tr>`,
    )
    .join('');
  return `<table role="table" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px 0;border-collapse:collapse;"><caption style="text-align:left;padding:0 0 6px 0;font-family:${FONT};font-size:14px;font-weight:600;color:${INK};">${escapeHtml(t.caption)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function calloutBox(c: Callout): string {
  const col = CALLOUT_COLOURS[c.tone];
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px 0;"><tr><td style="background:${col.bg};border-left:4px solid ${col.border};padding:10px 14px;font-family:${FONT};font-size:14px;line-height:20px;color:${col.text};">${escapeHtml(c.text)}</td></tr></table>`;
}

function quoteBox(q: NonNullable<EmailBody['quote']>): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px 0;"><tr><td style="border-left:4px solid ${LINE};padding:6px 14px;font-family:${FONT};font-size:14px;line-height:20px;color:${BODY};"><span style="color:${MUTED};">${escapeHtml(q.label)}</span><br>${escapeHtml(q.text)}</td></tr></table>`;
}

function buttonLink(b: NonNullable<EmailBody['button']>): string {
  const href = safeUrl(b.url);
  if (!href) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 20px 0;"><tr><td style="background:${BRAND_RED};border-radius:8px;"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 22px;font-family:${FONT};font-size:15px;font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:8px;">${escapeHtml(b.label)}</a></td></tr></table>`;
}

export function renderHtml(body: EmailBody): string {
  const parts = [
    `<h1 style="margin:0 0 14px 0;font-family:${FONT};font-size:20px;line-height:28px;color:${INK};">${escapeHtml(body.heading)}</h1>`,
    ...body.paragraphs.map(paragraph),
    ...(body.callouts ?? []).map(calloutBox),
    body.details && body.details.length > 0 ? detailsTable(body.details) : '',
    body.table ? dataTable(body.table) : '',
    body.quote ? quoteBox(body.quote) : '',
    body.button ? buttonLink(body.button) : '',
  ].join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(body.heading)}</title></head>
<body style="margin:0;padding:0;background:#F3F4F6;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(body.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F3F4F6;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background:#FFFFFF;border:1px solid ${LINE};border-radius:12px;">
<tr><td style="background:${BRAND_RED};border-radius:12px 12px 0 0;padding:16px 24px;font-family:${FONT};font-size:17px;font-weight:700;color:#FFFFFF;">${escapeHtml(body.brand)}</td></tr>
<tr><td style="padding:24px;">${parts}</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid ${LINE};font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED};">${escapeHtml(body.footer)}</td></tr>
</table></td></tr></table>
</body></html>`;
}

/** The plain-text part: a real, readable email with the same content. */
export function renderText(body: EmailBody): string {
  const lines: string[] = [plain(body.heading), ''];
  for (const p of body.paragraphs) lines.push(plain(p), '');
  for (const c of body.callouts ?? []) lines.push(`! ${plain(c.text)}`, '');
  if (body.details && body.details.length > 0) {
    const width = Math.max(...body.details.map((d) => d.label.length));
    for (const d of body.details) lines.push(`${plain(d.label).padEnd(width)}  ${plain(d.value)}`);
    lines.push('');
  }
  if (body.table) {
    lines.push(plain(body.table.caption));
    for (const row of body.table.rows) lines.push(`  - ${row.map(plain).join(' | ')}`);
    lines.push('');
  }
  if (body.quote) lines.push(`${plain(body.quote.label)}`, `  "${plain(body.quote.text)}"`, '');
  if (body.button) {
    const href = safeUrl(body.button.url);
    if (href) lines.push(`${plain(body.button.label)}: ${href}`, '');
  }
  lines.push('--', plain(body.footer));
  return lines.join('\n');
}

export function renderEmail(subject: string, body: EmailBody): RenderedEmail {
  return {
    subject: plain(subject).replace(/[\r\n]+/g, ' '),
    text: renderText(body),
    html: renderHtml(body),
  };
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}
