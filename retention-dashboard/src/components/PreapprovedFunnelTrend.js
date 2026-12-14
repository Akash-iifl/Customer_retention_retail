import React, { useState, useRef, useEffect } from 'react';
import {
  Bar, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, LabelList, Legend,
} from 'recharts';
import ExcelJS from 'exceljs';
import { USE_MOCK } from '../mock/config';
import { funnelMonths } from '../mock/mockData';

// Own copy (not imported) so no other file is touched - same pattern every
// other component on this dashboard uses for the auth header.
const authHeaders = () => {
  const token = localStorage.getItem('auth_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

// WorkDrive links to each month's archived Master sheet for this funnel
// breakdown - same idea as PreapprovedConversion.js's MASTER_DATA_LINKS, kept
// as a separate copy here (not imported) so that file is never touched.
// Keyed by year, then month.
const MASTER_DATA_LINKS = {
  2026: {
    // Same July/August links as PreapprovedConversion.js's MASTER_DATA_LINKS
    // (that tab has no funnel-breakdown-specific sheet for these months).
    July:      'https://workdrive.zohoexternal.in/file/rykpe3eb78dc7510749e4a678fc8898100635',
    August:    'https://workdrive.zohoexternal.in/file/rykpe03790a83e4a7460cbf5504f3d4f00181',
    September: 'https://workdrive.zohoexternal.in/file/xl9oo2994520c986d4f90941a5e0ba6d723b5',
  },
};

// Source: July/August/September blocks are from September_data/Mont_on_
// preapproved conversion.xlsx, Sheet1 — three snapshot blocks, each a
// point-in-time pull of the preapproved pool's funnel status. Snapshot date
// -> reporting month confirmed by the user: 31-07-2026 snapshot -> July,
// 07-09-2026 snapshot -> August, 08-10-2026 snapshot -> September.
// October has no equivalent snapshot in that workbook, so this block is a
// one-off pull taken on 2026-10-28 (same build_context() + summary_from_
// context() classification mis_report_latest.py uses) - kept only as the
// fallback rendered before the live fetch below resolves, and if that fetch
// fails. The component now calls GET /api/mis-report/state-summary/current-
// month on mount and overwrites whichever month matches today's month name
// with the live rows, so this no longer needs manual re-running - see the
// useEffect in PreapprovedFunnelTrend() further down.
// Raw per-state counts only (no hardcoded percentages/national totals) -
// those are derived below so they can't drift out of sync with the counts
// the way this dashboard's existing Preapproved Conversion tab's separately
// hardcoded state-wise and all-India figures already have for one month.
const MONTH_FUNNEL_DATA = {
  2026: [
    {
      month: 'July',
      states: [
        { state: 'Andhra Pradesh',    preapproved: 11444,  actioned: 1976,  notActioned: 9468,   dropout: 921,  pipeline: 292,  breRejected: 113, sndb: 19,  disbursed: 632 },
        { state: 'Arunachal Pradesh', preapproved: 2639,   actioned: 269,   notActioned: 2370,   dropout: 50,   pipeline: 45,   breRejected: 15,  sndb: 1,   disbursed: 162 },
        { state: 'Assam',             preapproved: 23656,  actioned: 2220,  notActioned: 21436,  dropout: 698,  pipeline: 235,  breRejected: 38,  sndb: 14,  disbursed: 1241 },
        { state: 'Bihar',             preapproved: 181255, actioned: 23453, notActioned: 157802, dropout: 8855, pipeline: 4311, breRejected: 441, sndb: 185, disbursed: 9840 },
        { state: 'Chhattisgarh',      preapproved: 4628,   actioned: 598,   notActioned: 4030,   dropout: 298,  pipeline: 28,   breRejected: 0,   sndb: 2,   disbursed: 274 },
        { state: 'Goa',               preapproved: 1134,   actioned: 177,   notActioned: 957,    dropout: 94,   pipeline: 29,   breRejected: 14,  sndb: 4,   disbursed: 36 },
        { state: 'Gujarat',           preapproved: 11649,  actioned: 2190,  notActioned: 9459,   dropout: 928,  pipeline: 242,  breRejected: 64,  sndb: 7,   disbursed: 965 },
        { state: 'Haryana',           preapproved: 4159,   actioned: 676,   notActioned: 3483,   dropout: 308,  pipeline: 123,  breRejected: 30,  sndb: 1,   disbursed: 216 },
        { state: 'Jharkhand',         preapproved: 19465,  actioned: 3059,  notActioned: 16406,  dropout: 1377, pipeline: 374,  breRejected: 67,  sndb: 12,  disbursed: 1249 },
        { state: 'Karnataka',         preapproved: 40106,  actioned: 7732,  notActioned: 32374,  dropout: 3242, pipeline: 1605, breRejected: 315, sndb: 139, disbursed: 2453 },
        { state: 'Kerala',            preapproved: 12108,  actioned: 2277,  notActioned: 9831,   dropout: 640,  pipeline: 835,  breRejected: 129, sndb: 4,   disbursed: 678 },
        { state: 'Madhya Pradesh',    preapproved: 16800,  actioned: 2363,  notActioned: 14437,  dropout: 1080, pipeline: 150,  breRejected: 44,  sndb: 16,  disbursed: 1081 },
        { state: 'Maharashtra',       preapproved: 15781,  actioned: 2547,  notActioned: 13234,  dropout: 1293, pipeline: 112,  breRejected: 17,  sndb: 20,  disbursed: 1123 },
        { state: 'Odisha',            preapproved: 33786,  actioned: 6093,  notActioned: 27693,  dropout: 3361, pipeline: 127,  breRejected: 18,  sndb: 26,  disbursed: 2600 },
        { state: 'Puducherry',        preapproved: 619,    actioned: 135,   notActioned: 484,    dropout: 54,   pipeline: 20,   breRejected: 4,   sndb: 1,   disbursed: 56 },
        { state: 'Rajasthan',         preapproved: 26779,  actioned: 6331,  notActioned: 20448,  dropout: 2567, pipeline: 1514, breRejected: 291, sndb: 53,  disbursed: 1937 },
        { state: 'Tamil Nadu',        preapproved: 39690,  actioned: 8640,  notActioned: 31050,  dropout: 3724, pipeline: 1395, breRejected: 310, sndb: 52,  disbursed: 3201 },
        { state: 'Telangana',         preapproved: 9357,   actioned: 1863,  notActioned: 7494,   dropout: 1094, pipeline: 181,  breRejected: 37,  sndb: 33,  disbursed: 542 },
        { state: 'Tripura',           preapproved: 2577,   actioned: 325,   notActioned: 2252,   dropout: 88,   pipeline: 90,   breRejected: 17,  sndb: 1,   disbursed: 133 },
        { state: 'Uttar Pradesh',     preapproved: 78667,  actioned: 11746, notActioned: 66921,  dropout: 5124, pipeline: 3257, breRejected: 157, sndb: 38,  disbursed: 3228 },
        { state: 'West Bengal',       preapproved: 45587,  actioned: 6938,  notActioned: 38649,  dropout: 3269, pipeline: 736,  breRejected: 151, sndb: 38,  disbursed: 2798 },
      ],
    },
    {
      month: 'August',
      states: [
        { state: 'Andhra Pradesh',    preapproved: 10435,  actioned: 2547,  notActioned: 7888,   dropout: 1045, pipeline: 285,  breRejected: 128, sndb: 44,  disbursed: 1045 },
        { state: 'Arunachal Pradesh', preapproved: 2849,   actioned: 265,   notActioned: 2584,   dropout: 33,   pipeline: 49,   breRejected: 18,  sndb: 2,   disbursed: 163 },
        { state: 'Assam',             preapproved: 25472,  actioned: 2351,  notActioned: 23121,  dropout: 624,  pipeline: 275,  breRejected: 60,  sndb: 45,  disbursed: 1347 },
        { state: 'Bihar',             preapproved: 212068, actioned: 24107, notActioned: 187961, dropout: 8349, pipeline: 3566, breRejected: 603, sndb: 426, disbursed: 11163 },
        { state: 'Chhattisgarh',      preapproved: 4937,   actioned: 629,   notActioned: 4308,   dropout: 243,  pipeline: 39,   breRejected: 7,   sndb: 7,   disbursed: 333 },
        { state: 'Goa',               preapproved: 1376,   actioned: 140,   notActioned: 1236,   dropout: 58,   pipeline: 13,   breRejected: 1,   sndb: 7,   disbursed: 61 },
        { state: 'Gujarat',           preapproved: 14109,  actioned: 2494,  notActioned: 11615,  dropout: 827,  pipeline: 280,  breRejected: 108, sndb: 32,  disbursed: 1247 },
        { state: 'Haryana',           preapproved: 5335,   actioned: 802,   notActioned: 4533,   dropout: 379,  pipeline: 132,  breRejected: 47,  sndb: 4,   disbursed: 240 },
        { state: 'Jharkhand',         preapproved: 22114,  actioned: 2962,  notActioned: 19152,  dropout: 1025, pipeline: 377,  breRejected: 125, sndb: 55,  disbursed: 1380 },
        { state: 'Karnataka',         preapproved: 49825,  actioned: 9094,  notActioned: 40731,  dropout: 3414, pipeline: 1347, breRejected: 503, sndb: 264, disbursed: 3566 },
        { state: 'Kerala',            preapproved: 13324,  actioned: 2577,  notActioned: 10747,  dropout: 721,  pipeline: 683,  breRejected: 238, sndb: 23,  disbursed: 912 },
        { state: 'Madhya Pradesh',    preapproved: 18992,  actioned: 2788,  notActioned: 16204,  dropout: 1154, pipeline: 174,  breRejected: 32,  sndb: 60,  disbursed: 1368 },
        { state: 'Maharashtra',       preapproved: 18343,  actioned: 3203,  notActioned: 15140,  dropout: 1421, pipeline: 132,  breRejected: 61,  sndb: 46,  disbursed: 1543 },
        { state: 'Odisha',            preapproved: 37944,  actioned: 7825,  notActioned: 30119,  dropout: 4187, pipeline: 145,  breRejected: 61,  sndb: 96,  disbursed: 3336 },
        { state: 'Puducherry',        preapproved: 730,    actioned: 189,   notActioned: 541,    dropout: 84,   pipeline: 10,   breRejected: 3,   sndb: 4,   disbursed: 88 },
        { state: 'Rajasthan',         preapproved: 32418,  actioned: 7286,  notActioned: 25132,  dropout: 2819, pipeline: 1872, breRejected: 296, sndb: 114, disbursed: 2185 },
        { state: 'Tamil Nadu',        preapproved: 51573,  actioned: 12330, notActioned: 39243,  dropout: 5152, pipeline: 1573, breRejected: 560, sndb: 167, disbursed: 4878 },
        { state: 'Telangana',         preapproved: 15484,  actioned: 3245,  notActioned: 12239,  dropout: 1745, pipeline: 312,  breRejected: 117, sndb: 56,  disbursed: 1015 },
        { state: 'Tripura',           preapproved: 2997,   actioned: 331,   notActioned: 2666,   dropout: 116,  pipeline: 34,   breRejected: 16,  sndb: 4,   disbursed: 161 },
        { state: 'Uttar Pradesh',     preapproved: 114883, actioned: 14249, notActioned: 100634, dropout: 6635, pipeline: 2860, breRejected: 330, sndb: 184, disbursed: 4240 },
        { state: 'West Bengal',       preapproved: 49463,  actioned: 6751,  notActioned: 42712,  dropout: 2856, pipeline: 700,  breRejected: 255, sndb: 89,  disbursed: 2851 },
      ],
    },
    {
      month: 'September',
      states: [
        { state: 'Andhra Pradesh',    preapproved: 9151,   actioned: 2119,  notActioned: 7032,   dropout: 788,  pipeline: 401,  breRejected: 160, sndb: 39,  disbursed: 731 },
        { state: 'Arunachal Pradesh', preapproved: 2793,   actioned: 243,   notActioned: 2550,   dropout: 53,   pipeline: 72,   breRejected: 11,  sndb: 1,   disbursed: 106 },
        { state: 'Assam',             preapproved: 26714,  actioned: 2342,  notActioned: 24372,  dropout: 720,  pipeline: 322,  breRejected: 62,  sndb: 37,  disbursed: 1201 },
        { state: 'Bihar',             preapproved: 216542, actioned: 29187, notActioned: 187355, dropout: 9982, pipeline: 5134, breRejected: 639, sndb: 443, disbursed: 12989 },
        { state: 'Chhattisgarh',      preapproved: 5197,   actioned: 720,   notActioned: 4477,   dropout: 253,  pipeline: 58,   breRejected: 26,  sndb: 5,   disbursed: 378 },
        { state: 'Goa',               preapproved: 1288,   actioned: 232,   notActioned: 1056,   dropout: 118,  pipeline: 19,   breRejected: 5,   sndb: 2,   disbursed: 88 },
        { state: 'Gujarat',           preapproved: 13690,  actioned: 2483,  notActioned: 11207,  dropout: 907,  pipeline: 302,  breRejected: 87,  sndb: 30,  disbursed: 1157 },
        { state: 'Haryana',           preapproved: 5070,   actioned: 799,   notActioned: 4271,   dropout: 410,  pipeline: 128,  breRejected: 44,  sndb: 9,   disbursed: 208 },
        { state: 'Jharkhand',         preapproved: 22177,  actioned: 3490,  notActioned: 18687,  dropout: 1227, pipeline: 579,  breRejected: 103, sndb: 35,  disbursed: 1546 },
        { state: 'Karnataka',         preapproved: 44800,  actioned: 8775,  notActioned: 36025,  dropout: 3495, pipeline: 1563, breRejected: 396, sndb: 199, disbursed: 3122 },
        { state: 'Kerala',            preapproved: 12418,  actioned: 2431,  notActioned: 9987,   dropout: 855,  pipeline: 607,  breRejected: 157, sndb: 18,  disbursed: 794 },
        { state: 'Madhya Pradesh',    preapproved: 19243,  actioned: 3172,  notActioned: 16071,  dropout: 1325, pipeline: 220,  breRejected: 31,  sndb: 52,  disbursed: 1544 },
        { state: 'Maharashtra',       preapproved: 17732,  actioned: 2849,  notActioned: 14883,  dropout: 1346, pipeline: 157,  breRejected: 44,  sndb: 55,  disbursed: 1247 },
        { state: 'Odisha',            preapproved: 37992,  actioned: 7864,  notActioned: 30128,  dropout: 4220, pipeline: 284,  breRejected: 67,  sndb: 97,  disbursed: 3196 },
        { state: 'Puducherry',        preapproved: 650,    actioned: 189,   notActioned: 461,    dropout: 72,   pipeline: 34,   breRejected: 5,   sndb: 4,   disbursed: 74 },
        { state: 'Rajasthan',         preapproved: 33798,  actioned: 7312,  notActioned: 26486,  dropout: 2793, pipeline: 1780, breRejected: 255, sndb: 111, disbursed: 2373 },
        { state: 'Tamil Nadu',        preapproved: 45091,  actioned: 11054, notActioned: 34037,  dropout: 4457, pipeline: 2048, breRejected: 400, sndb: 208, disbursed: 3941 },
        { state: 'Telangana',         preapproved: 14151,  actioned: 3679,  notActioned: 10472,  dropout: 1833, pipeline: 505,  breRejected: 145, sndb: 52,  disbursed: 1144 },
        { state: 'Tripura',           preapproved: 2946,   actioned: 272,   notActioned: 2674,   dropout: 79,   pipeline: 47,   breRejected: 13,  sndb: 5,   disbursed: 128 },
        { state: 'Uttar Pradesh',     preapproved: 113312, actioned: 16587, notActioned: 96725,  dropout: 7507, pipeline: 3693, breRejected: 297, sndb: 207, disbursed: 4883 },
        { state: 'West Bengal',       preapproved: 50727,  actioned: 7895,  notActioned: 42832,  dropout: 2781, pipeline: 1159, breRejected: 223, sndb: 120, disbursed: 3612 },
      ],
    },
    {
      month: 'October',
      states: [
        { state: 'Andhra Pradesh',    preapproved: 15052,  actioned: 3262,  notActioned: 11790,  dropout: 1458, pipeline: 501,  breRejected: 198, sndb: 58,  disbursed: 1047 },
        { state: 'Arunachal Pradesh', preapproved: 2755,   actioned: 140,   notActioned: 2615,   dropout: 45,   pipeline: 28,   breRejected: 4,   sndb: 4,   disbursed: 59 },
        { state: 'Assam',             preapproved: 31843,  actioned: 1955,  notActioned: 29888,  dropout: 699,  pipeline: 242,  breRejected: 52,  sndb: 46,  disbursed: 916 },
        { state: 'Bihar',             preapproved: 224215, actioned: 27242, notActioned: 196973, dropout: 9985, pipeline: 4927, breRejected: 577, sndb: 683, disbursed: 11070 },
        { state: 'Chhattisgarh',      preapproved: 5422,   actioned: 631,   notActioned: 4791,   dropout: 240,  pipeline: 47,   breRejected: 4,   sndb: 8,   disbursed: 332 },
        { state: 'Goa',               preapproved: 1303,   actioned: 176,   notActioned: 1127,   dropout: 83,   pipeline: 12,   breRejected: 1,   sndb: 5,   disbursed: 75 },
        { state: 'Gujarat',           preapproved: 11970,  actioned: 1860,  notActioned: 10110,  dropout: 800,  pipeline: 169,  breRejected: 41,  sndb: 38,  disbursed: 812 },
        { state: 'Haryana',           preapproved: 4499,   actioned: 529,   notActioned: 3970,   dropout: 242,  pipeline: 103,  breRejected: 30,  sndb: 4,   disbursed: 150 },
        { state: 'Jharkhand',         preapproved: 24279,  actioned: 3203,  notActioned: 21076,  dropout: 1372, pipeline: 522,  breRejected: 55,  sndb: 51,  disbursed: 1203 },
        { state: 'Karnataka',         preapproved: 48553,  actioned: 8035,  notActioned: 40518,  dropout: 3261, pipeline: 1301, breRejected: 423, sndb: 216, disbursed: 2834 },
        { state: 'Kerala',            preapproved: 15012,  actioned: 3251,  notActioned: 11761,  dropout: 1043, pipeline: 930,  breRejected: 127, sndb: 32,  disbursed: 1119 },
        { state: 'Madhya Pradesh',    preapproved: 19332,  actioned: 2709,  notActioned: 16623,  dropout: 1265, pipeline: 96,   breRejected: 15,  sndb: 59,  disbursed: 1274 },
        { state: 'Maharashtra',       preapproved: 19299,  actioned: 2476,  notActioned: 16823,  dropout: 1262, pipeline: 91,   breRejected: 33,  sndb: 47,  disbursed: 1043 },
        { state: 'Odisha',            preapproved: 42854,  actioned: 8210,  notActioned: 34644,  dropout: 4392, pipeline: 178,  breRejected: 21,  sndb: 101, disbursed: 3518 },
        { state: 'Puducherry',        preapproved: 790,    actioned: 206,   notActioned: 584,    dropout: 68,   pipeline: 26,   breRejected: 7,   sndb: 4,   disbursed: 101 },
        { state: 'Rajasthan',         preapproved: 31002,  actioned: 5890,  notActioned: 25112,  dropout: 2286, pipeline: 1315, breRejected: 186, sndb: 133, disbursed: 1970 },
        { state: 'Tamil Nadu',        preapproved: 54110,  actioned: 13420, notActioned: 40690,  dropout: 5154, pipeline: 1827, breRejected: 309, sndb: 176, disbursed: 5954 },
        { state: 'Telangana',         preapproved: 17410,  actioned: 3795,  notActioned: 13615,  dropout: 2169, pipeline: 444,  breRejected: 146, sndb: 51,  disbursed: 985 },
        { state: 'Tripura',           preapproved: 3369,   actioned: 197,   notActioned: 3172,   dropout: 62,   pipeline: 26,   breRejected: 15,  sndb: 6,   disbursed: 88 },
        { state: 'Uttar Pradesh',     preapproved: 109471, actioned: 11855, notActioned: 97616,  dropout: 5168, pipeline: 2174, breRejected: 317, sndb: 182, disbursed: 4014 },
        { state: 'West Bengal',       preapproved: 55263,  actioned: 6480,  notActioned: 48783,  dropout: 2460, pipeline: 819,  breRejected: 111, sndb: 132, disbursed: 2958 },
      ],
    },
  ],
};

// Color plan (dataviz skill, validated via scripts/validate_palette.js):
// Actioned/Not Actioned is an "emphasis" pair (1 hue + gray, not two
// competing categorical hues — gray is deliberately desaturated so it reads
// as context, not identity). The 5 Actioned-outcome buckets are a true
// categorical set, assigned the validated 5-slot order (blue/orange/aqua/
// yellow/magenta, worst adjacent CVD ΔE 9.1, worst normal-vision ΔE 19.6 —
// both clear the gates) — fixed per entity, never reassigned by rank, so the
// same bucket keeps the same color in every chart on this tab, including the
// state-wise section below.
const COLOR = {
  actioned:    '#2a78d6', // categorical slot 1 (blue) — the headline split
  notActioned: '#64748b', // de-emphasis gray — context, not a competing hue
  disbursed:   '#2a78d6', // slot 1 — success outcome, leads the legend
  pipeline:    '#eb6834', // slot 2
  sndb:        '#1baf7a', // slot 3
  dropout:     '#eda100', // slot 4
  breRejected: '#e87ba4', // slot 5
};

const OUTCOME_METRICS = [
  { key: 'disbursed',   label: 'Disbursed' },
  { key: 'pipeline',    label: 'Pipeline' },
  { key: 'sndb',        label: 'SNDB' },
  { key: 'dropout',     label: 'Customer Dropout' },
  { key: 'breRejected', label: 'BRE Rejected' },
];

const ALL_METRICS = [
  { key: 'actioned',    label: 'Actioned' },
  { key: 'notActioned', label: 'Not Actioned' },
  ...OUTCOME_METRICS,
];

const MONTH_ORDER = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const TOOLTIP_STYLE = {
  background: '#1e293b', padding: '12px 16px',
  borderRadius: 8, fontSize: 13, color: '#f1f5f9',
};

function fmt(n) {
  return (n || 0).toLocaleString('en-IN');
}
function pct(n, d) {
  return d ? (n / d) * 100 : null;
}

// Real .xlsx (not CSV) via ExcelJS, built client-side - a plain blue fill +
// white bold text on row 1, the way the backend's xlsxwriter-built reports
// style their header rows (see mis_state_summary_july2026.py), but generated
// in the browser since this chart's data never leaves the frontend.
const EXCEL_HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
const EXCEL_HEADER_FONT = { color: { argb: 'FFFFFFFF' }, bold: true };

// Every funnel bucket goes in, not just whichever metric is plotted right
// now, so each file is a standalone summary rather than a screenshot of its
// chart. Each bucket's count is immediately followed by its own "% of
// Pre-approved" column, matching the value+rate pairing already shown on the
// chart bars.
function sheetHeaderRow() {
  const cols = ['Month', 'Pre-approved'];
  ALL_METRICS.forEach(c => cols.push(c.label, `${c.label} %`));
  return cols;
}

function sheetDataRow(row) {
  const vals = [row.month, row.preapproved ?? 0];
  ALL_METRICS.forEach(c => {
    const p = pct(row[c.key], row.preapproved);
    vals.push(row[c.key] ?? 0, p == null ? '' : `${p.toFixed(1)}%`);
  });
  return vals;
}

const CENTER_MIDDLE = { horizontal: 'center', vertical: 'middle' };

function addSummarySheet(workbook, name, rows) {
  // Sheet names are capped at 31 chars and can't hold most special chars -
  // state names here are plain enough that only the length cap ever bites.
  const sheet = workbook.addWorksheet(name.slice(0, 31));
  const header = sheet.addRow(sheetHeaderRow());
  header.eachCell(cell => {
    cell.fill = EXCEL_HEADER_FILL;
    cell.font = EXCEL_HEADER_FONT;
    cell.alignment = CENTER_MIDDLE;
  });
  rows.forEach(row => {
    const dataRow = sheet.addRow(sheetDataRow(row));
    dataRow.eachCell(cell => { cell.alignment = CENTER_MIDDLE; });
  });
  sheet.columns.forEach(col => { col.width = 16; });
}

async function downloadExcel(filename, fillWorkbook) {
  const workbook = new ExcelJS.Workbook();
  fillWorkbook(workbook);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Sums every state's counts into one all-India row per month, and derives
// rates from those summed counts rather than averaging per-state
// percentages (which would misweight small states against Bihar/UP).
function buildNationalTrend(monthsData) {
  return monthsData.map(({ month, states }) => {
    const t = states.reduce((acc, s) => {
      acc.preapproved += s.preapproved;
      acc.actioned    += s.actioned;
      acc.notActioned += s.notActioned;
      acc.dropout     += s.dropout;
      acc.pipeline    += s.pipeline;
      acc.breRejected += s.breRejected;
      acc.sndb        += s.sndb;
      acc.disbursed   += s.disbursed;
      return acc;
    }, { preapproved: 0, actioned: 0, notActioned: 0, dropout: 0, pipeline: 0, breRejected: 0, sndb: 0, disbursed: 0 });
    return { month, ...t, actionedRate: pct(t.actioned, t.preapproved) };
  });
}

// Same shape as buildNationalTrend but for a single state instead of summed
// across all of them - one row per month, straight from that state's own
// counts (no aggregation needed, there's only one state to pull per month).
function buildStateTrend(monthsData, stateName) {
  return monthsData.map(({ month, states }) => {
    const row = states.find(s => s.state === stateName) || {};
    return { month, ...row };
  });
}

// Same chart the existing Preapproved Conversion tab uses for Pre-approved
// vs Disbursed (PreapprovedConversion.js's MonthlyComboChart) - reproduced
// here rather than imported, so that file is never touched - generalized so
// the second bar/line can be any funnel metric instead of being hardcoded to
// Disbursed. Two bars per month (Pre-approved indigo, the selected metric in
// its fixed color) each with a value + growth-multiple label, plus a
// metric-rate line on its own axis. Colors, label style, legend and tooltip
// shape are unchanged from that original chart - only the metric is now a
// parameter instead of being fixed.
// A deep navy, same blue family as Disbursed's bar (so the two read as a
// matched pair) but dark enough to stay clearly distinct from it - the
// earlier dark-slate gray felt flat next to the bright metric colors, and
// before that an indigo was close enough to the default Disbursed blue to
// blend in.
const PRE_APPROVED_COLOR = '#1e3a8a';
const RATE_LINE_COLOR = '#f59e0b';

function NationalComboChart({ data, metricKey, metricLabel, metricColor }) {
  const basePre = data[0]?.preapproved || null;
  const baseMetric = data[0]?.[metricKey] || null;
  const withRate = data.map(d => ({
    ...d,
    rate: d.preapproved ? (d[metricKey] / d.preapproved) * 100 : null,
    preMult: basePre ? d.preapproved / basePre : null,
    metricMult: baseMetric ? d[metricKey] / baseMetric : null,
  }));
  // Pre-approved bar: value + growth-multiple ("x") vs the first month.
  // Metric bar: value + its own conversion rate (%) off Pre-approved -
  // the "x" multiple is only meaningful on the Pre-approved bar, so the
  // metric bar shows the rate instead rather than repeating it.
  function valueAndMultLabel(isPre) {
    return ({ x, y, width, index }) => {
      const d = withRate[index];
      const sub = isPre ? (d.preMult == null ? '' : `${d.preMult.toFixed(2)}x`) : (d.rate == null ? '' : `${d.rate.toFixed(1)}%`);
      const val = isPre ? d.preapproved : d[metricKey];
      const color = isPre ? PRE_APPROVED_COLOR : RATE_LINE_COLOR;
      return (
        <g>
          <text x={x + width / 2} y={y - 22} textAnchor="middle" style={{ fontSize: 14, fontWeight: 700, fill: '#1e293b' }}>
            {fmt(val)}
          </text>
          <text x={x + width / 2} y={y - 7} textAnchor="middle" style={{ fontSize: 13, fontWeight: 700, fill: color }}>
            {sub}
          </text>
        </g>
      );
    };
  }
  return (
    <ResponsiveContainer width="100%" height={420}>
      <ComposedChart data={withRate} margin={{ top: 42, right: 16, bottom: 8, left: 8 }} barGap={35}>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
        <XAxis dataKey="month" tick={{ fontSize: 13, fill: '#475569' }} axisLine={{ stroke: '#e2e8f0' }} tickLine={false} />
        <YAxis yAxisId="count" tick={{ fontSize: 12, fill: '#94a3b8' }} tickFormatter={fmt} width={72} axisLine={false} tickLine={false} />
        <YAxis yAxisId="rate" orientation="right" tick={{ fontSize: 12, fill: '#94a3b8' }}
          tickFormatter={v => `${v}%`} width={48} axisLine={false} tickLine={false} />
        <Tooltip
          cursor={{ fill: 'rgba(148,163,184,0.12)' }}
          content={({ payload, label: month }) => {
            if (!payload?.length) return null;
            const d = payload[0]?.payload || {};
            return (
              <div style={TOOLTIP_STYLE}>
                <div style={{ fontWeight: 700, marginBottom: 4 }}>{month}</div>
                <div>Pre-approved: <strong style={{ color: PRE_APPROVED_COLOR }}>{fmt(d.preapproved)}</strong>
                  {d.preMult != null && <span style={{ color: '#94a3b8' }}> ({d.preMult.toFixed(2)}x)</span>}</div>
                <div>{metricLabel}: <strong style={{ color: metricColor }}>{fmt(d[metricKey])}</strong>
                  {d.metricMult != null && <span style={{ color: '#94a3b8' }}> ({d.metricMult.toFixed(2)}x)</span>}</div>
                <div>{metricLabel} rate: <strong style={{ color: RATE_LINE_COLOR }}>{d.rate == null ? '—' : `${d.rate.toFixed(1)}%`}</strong></div>
              </div>
            );
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Bar yAxisId="count" dataKey="preapproved" name="Pre-approved" fill={PRE_APPROVED_COLOR} radius={[4, 4, 0, 0]} barSize={56}>
          <LabelList dataKey="preapproved" position="top" content={valueAndMultLabel(true)} />
        </Bar>
        <Bar yAxisId="count" dataKey={metricKey} name={metricLabel} fill={metricColor} radius={[4, 4, 0, 0]} barSize={56}>
          <LabelList dataKey={metricKey} position="top" content={valueAndMultLabel(false)} />
        </Bar>
        <Line yAxisId="rate" type="monotone" dataKey="rate" name={`${metricLabel} %`} stroke={RATE_LINE_COLOR} strokeWidth={2}
          dot={{ r: 4, fill: RATE_LINE_COLOR }}
          label={({ x, y, value }) => (
            <text x={x} y={y - 12} textAnchor="middle" style={{ fontSize: 11, fontWeight: 700, fill: '#b45309' }}>
              {value == null ? '' : `${value.toFixed(1)}%`}
            </text>
          )}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// "Download Master Data" - same component as PreapprovedConversion.js's
// MasterDataDownload (own copy, that file is never touched): a small
// dropdown listing the months that have an archived Master sheet link,
// opened on click and closed on an outside click. The current month has no
// archived WorkDrive snapshot (nobody's generated one), so instead of
// leaving it out entirely, its row calls the same State MIS Report API the
// MIS Report tab's own download button uses (/api/mis-report/state-summary)
// - live data straight from the backend, not a stale month-end file.
function MasterDataDownload({ year }) {
  const [open, setOpen] = useState(false);
  const [liveBusy, setLiveBusy] = useState(false);
  // Download progress for the live row, same shape as MisReport.js's own
  // sumPct/sumReceivedMB: null until bytes start arriving, then 0-100 once
  // the total size is known, or -1 when it isn't.
  const [livePct, setLivePct] = useState(null);
  const [liveReceivedMB, setLiveReceivedMB] = useState(0);
  const ref = useRef(null);

  useEffect(() => {
    function handler(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const links = MASTER_DATA_LINKS[year] || {};
  const currentMonthName = new Date().toLocaleString('en-US', { month: 'long' });
  // Static WorkDrive-link months plus the live current-month row, merged into
  // one chronologically sorted list rather than the live row always sitting
  // first - it belongs wherever it falls in the calendar (next to September).
  // Excludes any static entry that happens to share the current month's name
  // so the live row is never duplicated.
  const rows = [
    ...Object.keys(links).filter(m => m !== currentMonthName).map(m => ({ month: m, live: false })),
    { month: currentMonthName, live: true },
  ].sort((a, b) => MONTH_ORDER.indexOf(a.month) - MONTH_ORDER.indexOf(b.month));

  // Own copy of MisReport.js's handleStateSummary (that file is never
  // touched) - the same ~150MB workbook, so it needs the same resumable,
  // range-retry download: a dropped connection resumes from the bytes
  // already received (HTTP Range) instead of restarting from zero.
  async function handleDownloadLiveMaster() {
    setLiveBusy(true);
    setLivePct(null);
    setLiveReceivedMB(0);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const MAX_RETRIES = 6;
    const url = '/api/mis-report/state-summary';
    const chunks = [];
    let received = 0;
    let total = 0;
    let etag = null;
    let failures = 0;
    try {
      for (;;) {
        const headers = { ...authHeaders() };
        if (received > 0) {
          headers.Range = `bytes=${received}-`;
          if (etag) headers['If-Range'] = etag;
        }
        let res;
        try {
          res = await fetch(url, { headers });
        } catch (netErr) {
          if (++failures > MAX_RETRIES) throw netErr;
          await sleep(1500 * failures);
          continue;
        }
        if (res.status !== 200 && res.status !== 206) throw new Error(`Failed: ${res.status}`);

        if (res.status === 200) {
          chunks.length = 0;
          received = 0;
          total = Number(res.headers.get('content-length')) || 0;
        } else {
          const m = (res.headers.get('content-range') || '').match(/\/(\d+)$/);
          if (m) total = Number(m[1]);
        }
        etag = res.headers.get('etag') || etag;

        try {
          const reader = res.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.length;
            setLiveReceivedMB(received / 1048576);
            setLivePct(total ? Math.round((received / total) * 100) : -1);
          }
          break;
        } catch (streamErr) {
          if (++failures > MAX_RETRIES) throw streamErr;
          await sleep(1500 * failures);
        }
      }
      const blob = new Blob(chunks);
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `State_MIS_Report_${currentMonthName}_${year}.xlsx`;
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch (e) {
      alert(e.message);
    } finally {
      setLiveBusy(false);
      setLivePct(null);
      setLiveReceivedMB(0);
      setOpen(false);
    }
  }

  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          padding: '9px 18px', borderRadius: 8, border: 'none',
          background: '#1d4ed8', color: '#fff', fontSize: 13, fontWeight: 600,
          cursor: 'pointer', whiteSpace: 'nowrap',
        }}
      >
        ⬇ Download Master Data
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', left: 0, right: 0, zIndex: 20,
          background: '#fff', border: '1px solid #dfe4ea', borderRadius: 8,
          boxShadow: '0 4px 16px rgba(15,23,42,0.12)', overflow: 'hidden',
        }}>
          {rows.map(r => r.live ? (
            <div
              key={r.month}
              onClick={liveBusy ? undefined : handleDownloadLiveMaster}
              style={{
                display: 'block', padding: '10px 16px', fontSize: 13,
                color: liveBusy ? '#94a3b8' : '#0f172a', whiteSpace: 'nowrap',
                cursor: liveBusy ? 'default' : 'pointer',
              }}
              onMouseEnter={e => { if (!liveBusy) e.currentTarget.style.background = '#f1f5f9'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
            >
              {liveBusy
                ? (livePct === null
                    ? 'Preparing State MIS Report…'
                    : livePct >= 0
                      ? `Downloading ${livePct}%`
                      : `Downloading ${liveReceivedMB.toFixed(1)} MB`)
                : `${r.month} ${year}`}
            </div>
          ) : (
            <a
              key={r.month}
              href={links[r.month]}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              style={{
                display: 'block', padding: '10px 16px', fontSize: 13,
                color: '#0f172a', textDecoration: 'none', whiteSpace: 'nowrap',
              }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f1f5f9'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
            >
              {r.month} {year}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

// Multi-select state filter, same interaction shape as the dropdown-with-
// outside-click-close pattern MasterDataDownload already uses on this tab
// (the app's global FilterBar has an equivalent MultiSelect, but it's a
// local, unexported component tied to FilterBar.css - this is a standalone
// copy with inline styles so this file doesn't reach into another file).
// Only narrows the state-wise chart below - showing all 21 states in that
// per-state bar+bar+line format at once isn't readable, so this exists to
// pick a manageable handful; the all-India trend above is unaffected.
function StateFilter({ allStates, selected, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function handler(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const toggle = (s) =>
    onChange(selected.includes(s) ? selected.filter(x => x !== s) : [...selected, s]);

  const label =
    selected.length === 0 ? 'Select a state' :
    selected.length === 1 ? selected[0] :
    `${selected.length} states`;

  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          padding: '7px 12px', borderRadius: 6, border: '1px solid #dfe4ea', fontSize: 13,
          background: '#fff', color: '#0f172a', cursor: 'pointer', minWidth: 150,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        }}
      >
        <span>{label}</span>
        <span style={{ color: '#94a3b8', fontSize: 11 }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 20, minWidth: 210,
          maxHeight: 280, overflowY: 'auto',
          background: '#fff', border: '1px solid #dfe4ea', borderRadius: 8,
          boxShadow: '0 4px 16px rgba(15,23,42,0.12)',
        }}>
          <div
            onClick={() => { onChange(['Andhra Pradesh']); setOpen(false); }}
            style={{ padding: '9px 14px', fontSize: 13, fontWeight: 600, color: '#1d4ed8', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}
          >
            Reset to default (Andhra Pradesh)
          </div>
          {allStates.map(s => (
            <div
              key={s}
              onClick={() => toggle(s)}
              style={{ padding: '8px 14px', fontSize: 13, color: '#0f172a', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
            >
              <span style={{ width: 14, color: '#1d4ed8' }}>{selected.includes(s) ? '✓' : ''}</span>
              {s}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Single-select metric dropdown, styled to match StateFilter's button+panel
// instead of a native <select> - same visual language across every dropdown
// on this tab. Single-select, so picking an option just sets it and closes,
// no checkmarks/toggle needed.
function MetricFilter({ metrics, selected, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    function handler(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const label = metrics.find(m => m.key === selected)?.label || 'Select a metric';

  return (
    <div style={{ position: 'relative' }} ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          padding: '7px 12px', borderRadius: 6, border: '1px solid #dfe4ea', fontSize: 13,
          background: '#fff', color: '#0f172a', cursor: 'pointer', minWidth: 150,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        }}
      >
        <span>{label}</span>
        <span style={{ color: '#94a3b8', fontSize: 11 }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 6px)', right: 0, zIndex: 20, minWidth: 210,
          maxHeight: 280, overflowY: 'auto',
          background: '#fff', border: '1px solid #dfe4ea', borderRadius: 8,
          boxShadow: '0 4px 16px rgba(15,23,42,0.12)',
        }}>
          {metrics.map(m => (
            <div
              key={m.key}
              onClick={() => { onChange(m.key); setOpen(false); }}
              style={{ padding: '8px 14px', fontSize: 13, color: '#0f172a', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}
              onMouseEnter={e => { e.currentTarget.style.background = '#f8fafc'; }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; }}
            >
              <span style={{ width: 14, color: '#1d4ed8' }}>{selected === m.key ? '✓' : ''}</span>
              {m.label}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function PreapprovedFunnelTrend() {
  const [year] = useState(2026);

  // Live replacement for whichever hardcoded month matches today's month
  // name - null until the fetch resolves, so the chart renders the
  // hardcoded fallback immediately rather than an empty state, then swaps
  // in the live numbers once they arrive. A failed fetch just leaves this
  // null forever, so the fallback silently keeps showing - same degrade-to-
  // last-known-good pattern core/db.py's fetch_* functions use.
  const [liveCurrentMonthStates, setLiveCurrentMonthStates] = useState(null);
  useEffect(() => {
    let cancelled = false;
    fetch('/api/mis-report/state-summary/current-month', { headers: authHeaders() })
      .then(res => { if (!res.ok) throw new Error(`Failed: ${res.status}`); return res.json(); })
      .then(rows => { if (!cancelled && Array.isArray(rows) && rows.length) setLiveCurrentMonthStates(rows); })
      .catch(() => {}); // fallback below keeps showing
    return () => { cancelled = true; };
  }, []);

  const currentMonthName = new Date().toLocaleString('en-US', { month: 'long' });
  // Mock mode: retail-scale Jul-Dec months generated from the same mock
  // dataset as every other tab, instead of the hardcoded MFI-scale blocks.
  // Computed per render, not at import: the mock base is swapped for the live
  // /api/retail-base copy after the app has loaded.
  const source = USE_MOCK ? funnelMonths() : MONTH_FUNNEL_DATA;
  const monthsData = (source[year] || []).map(m =>
    m.month === currentMonthName && liveCurrentMonthStates ? { ...m, states: liveCurrentMonthStates } : m
  );
  const nationalTrend = buildNationalTrend(monthsData);

  // Metric for the all-India trend chart above.
  const [selectedMetric, setSelectedMetric] = useState('disbursed');
  // Separate metric for the state-wise charts below - independent of the
  // all-India one, so you can e.g. watch Disbursed nationally while
  // checking BRE Rejected for a particular state.
  const [selectedStateMetric, setSelectedStateMetric] = useState('disbursed');
  // State filter, defaulting to Andhra Pradesh - each selected state gets
  // its own month-on-month chart below, in the exact same Pre-approved +
  // metric + rate-line format as the all-India chart above.
  const [selectedStates, setSelectedStates] = useState(['Andhra Pradesh']);

  const allStateNames = [...(monthsData[0]?.states.map(s => s.state) || [])].sort();
  const metricDef = ALL_METRICS.find(m => m.key === selectedMetric);
  const stateMetricDef = ALL_METRICS.find(m => m.key === selectedStateMetric);
  const stateTrends = selectedStates.map(state => ({ state, rows: buildStateTrend(monthsData, state) }));

  const handleDownloadNationalData = () => {
    downloadExcel(`Preapproved_Funnel_Trend_AllIndia_${year}.xlsx`, wb => addSummarySheet(wb, 'All-India', nationalTrend));
  };
  const handleDownloadStateData = () => {
    downloadExcel(`Preapproved_Funnel_Trend_States_${year}.xlsx`, wb => {
      stateTrends.forEach(({ state, rows }) => addSummarySheet(wb, state, rows));
    });
  };

  if (!monthsData.length) {
    return <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8' }}>No data for {year}</div>;
  }

  return (
    <div style={{ padding: '8px 0' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 700, color: '#0f172a' }}>Preapproved Funnel Breakdown</div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>
            Pre-approved pool vs whichever funnel stage you pick below, month on month
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              Metric
            </span>
            <MetricFilter metrics={ALL_METRICS} selected={selectedMetric} onChange={setSelectedMetric} />
          </div>
          <MasterDataDownload year={year} />
        </div>
      </div>

      <div style={{ background: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.07)', marginBottom: 28 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 4 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
            Pre-approved vs {metricDef.label} — Monthly Trend
          </div>
          <button
            onClick={handleDownloadNationalData}
            style={{
              padding: '6px 14px', borderRadius: 6, border: '1px solid #1d4ed8',
              background: '#fff', color: '#1d4ed8', fontSize: 12, fontWeight: 600,
              cursor: 'pointer', whiteSpace: 'nowrap',
            }}
          >
            ⬇ Download Summary
          </button>
        </div>
        <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
          Pool size, what reached {metricDef.label.toLowerCase()}, and the {metricDef.label.toLowerCase()} rate — all-India
        </div>
        <NationalComboChart data={nationalTrend} metricKey={selectedMetric} metricLabel={metricDef.label} metricColor={COLOR[selectedMetric]} />
      </div>

      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a' }}>
            State-wise Monthly Trend
          </div>
          <div style={{ fontSize: 13, color: '#64748b', marginTop: 2 }}>
            Pre-approved vs {stateMetricDef.label}, month on month, for the state(s) below
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              Metric
            </span>
            <MetricFilter metrics={ALL_METRICS} selected={selectedStateMetric} onChange={setSelectedStateMetric} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.4 }}>
              State
            </span>
            <StateFilter allStates={allStateNames} selected={selectedStates} onChange={setSelectedStates} />
          </div>
          <button
            onClick={handleDownloadStateData}
            disabled={stateTrends.length === 0}
            style={{
              padding: '7px 14px', borderRadius: 6, border: '1px solid #1d4ed8',
              background: '#fff', color: '#1d4ed8', fontSize: 12, fontWeight: 600,
              cursor: stateTrends.length === 0 ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
              opacity: stateTrends.length === 0 ? 0.5 : 1,
            }}
          >
            ⬇ Download Summary
          </button>
        </div>
      </div>

      {stateTrends.length === 0 ? (
        <div style={{ background: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.07)' }}>
          <div style={{ padding: 40, textAlign: 'center', color: '#94a3b8', fontSize: 13 }}>
            Select at least one state from the filter above
          </div>
        </div>
      ) : stateTrends.map(({ state, rows }) => (
        <div key={state} style={{ background: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 4px rgba(0,0,0,0.07)', marginBottom: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a', marginBottom: 4 }}>
            {state} — Pre-approved vs {stateMetricDef.label}
          </div>
          <div style={{ fontSize: 12, color: '#64748b', marginBottom: 12 }}>
            Pool size, what reached {stateMetricDef.label.toLowerCase()}, and the {stateMetricDef.label.toLowerCase()} rate
          </div>
          <NationalComboChart data={rows} metricKey={selectedStateMetric} metricLabel={stateMetricDef.label} metricColor={COLOR[selectedStateMetric]} />
        </div>
      ))}
    </div>
  );
}
