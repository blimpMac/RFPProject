export type MonthlyRfpRequest = {
  rfp_number: string | null;
  submitted_at: string;
  requestor_name: string;
  requestor_email?: string;
  company?: string | null;
  department: string;
  rfp_type: string;
  supplier_payee: string;
  amount: number | string;
  final_status: string;
};

export type MonthlyRfpReport = {
  month: number;
  year: number;
  timezone: 'Asia/Manila';
  count: number;
  rows: MonthlyRfpRequest[];
};

const PAGE_WIDTH = 842;
const PAGE_HEIGHT = 595;
const LEFT = 32;
const TABLE_WIDTH = 778;
const ROW_HEIGHT = 17;
const FIRST_PAGE_ROWS = 18;
const NEXT_PAGE_ROWS = 26;

const columns = [
  { key: 'rfp_number', label: 'RFP NUMBER', width: 84 },
  { key: 'submitted_at', label: 'DATE SUBMITTED', width: 72 },
  { key: 'requestor_name', label: 'REQUESTOR', width: 106 },
  { key: 'department', label: 'DEPARTMENT', width: 76 },
  { key: 'rfp_type', label: 'REQUEST TYPE', width: 120 },
  { key: 'supplier_payee', label: 'SUPPLIER / PAYEE', width: 128 },
  { key: 'amount', label: 'AMOUNT', width: 76 },
  { key: 'final_status', label: 'STATUS', width: 116 },
] as const;

function ascii(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .replace(/₱/gu, 'PHP ')
    .replace(/[^\x20-\x7e]/gu, '?');
}

function pdfString(value: unknown): string {
  return ascii(value).replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function text(
  value: unknown,
  x: number,
  y: number,
  size = 8,
  font: 'F1' | 'F2' = 'F1',
  color = '0.15 0.22 0.30',
): string {
  return (
    'BT /' +
    font +
    ' ' +
    size +
    ' Tf ' +
    color +
    ' rg 1 0 0 1 ' +
    x.toFixed(2) +
    ' ' +
    y.toFixed(2) +
    ' Tm (' +
    pdfString(value) +
    ') Tj ET'
  );
}

function fillRect(x: number, y: number, width: number, height: number, color: string): string {
  return 'q ' + color + ' rg ' + x + ' ' + y + ' ' + width + ' ' + height + ' re f Q';
}

function line(x1: number, y1: number, x2: number, y2: number, color = '0.84 0.87 0.90') {
  return 'q ' + color + ' RG 0.55 w ' + x1 + ' ' + y1 + ' m ' + x2 + ' ' + y2 + ' l S Q';
}

function truncate(value: unknown, width: number, size = 7.2): string {
  const normalized = ascii(value).replace(/\s+/gu, ' ').trim() || '-';
  const max = Math.max(4, Math.floor(width / (size * 0.52)));
  if (normalized.length <= max) return normalized;
  return normalized.slice(0, max - 3).trimEnd() + '...';
}

function amount(value: number | string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatAmount(value: number): string {
  return (
    'PHP ' + value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

function formatDate(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '-';
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

function periodLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, 15, 12)));
}

function generatedLabel(date: Date): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function wrapWords(value: string, maxLength: number): string[] {
  const words = value.split(/\s+/u).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? current + ' ' + word : word;
    if (next.length > maxLength && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function requestTypeSummary(rows: MonthlyRfpRequest[]): string[] {
  const summary = new Map<string, { count: number; total: number }>();
  for (const row of rows) {
    const requestType = row.rfp_type?.trim() || 'Unspecified';
    const current = summary.get(requestType) || { count: 0, total: 0 };
    current.count += 1;
    current.total += amount(row.amount);
    summary.set(requestType, current);
  }
  const entries = [...summary.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([requestType, value]) =>
        requestType + ': ' + value.count + ' request(s), ' + formatAmount(value.total),
    );
  return entries.length
    ? wrapWords(entries.join('  |  '), 150)
    : ['No submitted RFP requests were found for this month.'];
}

function drawHeader(
  report: MonthlyRfpReport,
  pageNumber: number,
  pageCount: number,
  generatedAt: Date,
  rows: MonthlyRfpRequest[],
): string[] {
  const commands: string[] = [];
  commands.push(fillRect(0, 505, PAGE_WIDTH, 90, '0.08 0.18 0.29'));
  commands.push(text('GREENLIGHT RFP MONITORING SYSTEM', LEFT, 570, 8, 'F2', '1 1 1'));
  commands.push(text('MONTHLY RFP REQUEST REPORT', LEFT, 545, 18, 'F2', '1 1 1'));
  commands.push(
    text(periodLabel(report.year, report.month), LEFT, 524, 10, 'F1', '0.86 0.91 0.96'),
  );
  commands.push(
    text(
      'Generated ' + generatedLabel(generatedAt) + ' (Asia/Manila)',
      590,
      570,
      8,
      'F1',
      '0.86 0.91 0.96',
    ),
  );
  commands.push(
    text('Page ' + pageNumber + ' of ' + pageCount, 730, 524, 8, 'F1', '0.86 0.91 0.96'),
  );

  if (pageNumber === 1) {
    const total = rows.reduce((sum, row) => sum + amount(row.amount), 0);
    const typeCount = new Set(rows.map((row) => row.rfp_type?.trim() || 'Unspecified')).size;
    const cards = [
      { x: LEFT, label: 'TOTAL REQUESTS', value: String(rows.length) },
      { x: 296, label: 'TOTAL REQUESTED AMOUNT', value: formatAmount(total) },
      { x: 560, label: 'REQUEST TYPES', value: String(typeCount) },
    ];
    for (const card of cards) {
      commands.push(fillRect(card.x, 452, 250, 42, '0.94 0.96 0.98'));
      commands.push(text(card.label, card.x + 10, 479, 7, 'F2', '0.35 0.42 0.50'));
      commands.push(text(card.value, card.x + 10, 461, 12, 'F2', '0.08 0.18 0.29'));
    }

    commands.push(text('REQUEST TYPE BREAKDOWN', LEFT, 434, 8, 'F2'));
    const breakdown = requestTypeSummary(rows);
    breakdown.slice(0, 3).forEach((entry, index) => {
      commands.push(text(entry, LEFT, 420 - index * 10, 7.2, 'F1', '0.28 0.35 0.43'));
    });
    if (breakdown.length > 3) {
      commands.push(
        text(
          '...and ' + (breakdown.length - 3) + ' more breakdown line(s).',
          LEFT,
          390,
          7,
          'F1',
          '0.42 0.47 0.53',
        ),
      );
    }
  } else {
    commands.push(text('REQUEST DETAILS (CONTINUED)', LEFT, 477, 9, 'F2'));
  }

  return commands;
}

function drawTableHeader(top: number): string[] {
  const commands = [fillRect(LEFT, top - 16, TABLE_WIDTH, 21, '0.12 0.27 0.41')];
  let x = LEFT;
  for (const column of columns) {
    commands.push(text(column.label, x + 4, top - 9, 6.5, 'F2', '1 1 1'));
    x += column.width;
  }
  return commands;
}

function drawRows(rows: MonthlyRfpRequest[], top: number): string[] {
  const commands: string[] = [];
  rows.forEach((row, index) => {
    const y = top - 29 - index * ROW_HEIGHT;
    if (index % 2 === 0)
      commands.push(fillRect(LEFT, y - 4, TABLE_WIDTH, ROW_HEIGHT, '0.96 0.97 0.98'));
    const values = [
      row.rfp_number || '-',
      formatDate(row.submitted_at),
      row.requestor_name,
      row.department,
      row.rfp_type || 'Unspecified',
      row.supplier_payee,
      formatAmount(amount(row.amount)),
      row.final_status,
    ];
    let x = LEFT;
    values.forEach((value, columnIndex) => {
      const column = columns[columnIndex];
      const fontSize = columnIndex === 6 ? 6.8 : 7.2;
      commands.push(text(truncate(value, column.width - 8, fontSize), x + 4, y + 2, fontSize));
      x += column.width;
    });
    commands.push(line(LEFT, y - 5, LEFT + TABLE_WIDTH, y - 5, '0.90 0.92 0.94'));
  });
  return commands;
}

function pageContent(
  report: MonthlyRfpReport,
  pageNumber: number,
  pageCount: number,
  pageRows: MonthlyRfpRequest[],
  generatedAt: Date,
): string {
  const commands = drawHeader(report, pageNumber, pageCount, generatedAt, report.rows);
  const tableTop = pageNumber === 1 ? 382 : 520;
  commands.push(...drawTableHeader(tableTop));
  if (pageRows.length) {
    commands.push(...drawRows(pageRows, tableTop));
  } else if (pageNumber === 1) {
    commands.push(
      text(
        'No requests were submitted during this reporting period.',
        LEFT + 4,
        tableTop - 42,
        9,
        'F1',
        '0.40 0.45 0.50',
      ),
    );
  }
  commands.push(line(LEFT, 35, LEFT + TABLE_WIDTH, 35));
  commands.push(
    text(
      'CONFIDENTIAL - For internal RFP monitoring and finance reporting only.',
      LEFT,
      22,
      7,
      'F1',
      '0.45 0.49 0.54',
    ),
  );
  commands.push(
    text('Page ' + pageNumber + ' of ' + pageCount, 750, 22, 7, 'F1', '0.45 0.49 0.54'),
  );
  return commands.join('\n');
}

export function buildMonthlyRfpReportPdf(report: MonthlyRfpReport, generatedAt = new Date()): Blob {
  const rows = [...report.rows].sort(
    (left, right) => new Date(left.submitted_at).getTime() - new Date(right.submitted_at).getTime(),
  );
  const pages: MonthlyRfpRequest[][] = [];
  pages.push(rows.slice(0, FIRST_PAGE_ROWS));
  let offset = FIRST_PAGE_ROWS;
  while (offset < rows.length) {
    pages.push(rows.slice(offset, offset + NEXT_PAGE_ROWS));
    offset += NEXT_PAGE_ROWS;
  }
  const pageCount = Math.max(1, pages.length);
  const contentStreams = pages.map((pageRows, index) =>
    pageContent(report, index + 1, pageCount, pageRows, generatedAt),
  );

  const objects: string[] = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] =
    '<< /Type /Pages /Kids [' +
    contentStreams.map((_, index) => 5 + index * 2 + ' 0 R').join(' ') +
    '] /Count ' +
    pageCount +
    ' >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>';

  contentStreams.forEach((stream, index) => {
    const pageObjectId = 5 + index * 2;
    const streamObjectId = pageObjectId + 1;
    const streamLength = new TextEncoder().encode(stream).length;
    objects[pageObjectId] =
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' +
      PAGE_WIDTH +
      ' ' +
      PAGE_HEIGHT +
      '] ' +
      '/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' +
      streamObjectId +
      ' 0 R >>';
    objects[streamObjectId] =
      '<< /Length ' + streamLength + ' >>\nstream\n' + stream + '\nendstream';
  });

  let output = '%PDF-1.4\n';
  const offsets = new Array(objects.length).fill(0);
  const encoder = new TextEncoder();
  for (let index = 1; index < objects.length; index += 1) {
    offsets[index] = encoder.encode(output).length;
    output += index + ' 0 obj\n' + objects[index] + '\nendobj\n';
  }
  const xrefOffset = encoder.encode(output).length;
  output += 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n';
  for (let index = 1; index < objects.length; index += 1) {
    output += String(offsets[index]).padStart(10, '0') + ' 00000 n \n';
  }
  output +=
    'trailer\n<< /Size ' + objects.length + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
  return new Blob([encoder.encode(output)], { type: 'application/pdf' });
}
