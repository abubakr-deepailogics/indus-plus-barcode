"use client";

import { useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import type { DateRange } from "react-day-picker";
import {
  Activity,
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Loader2,
  PackageCheck,
  QrCode,
} from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { fetchDashboardInsights } from "../services/dashboard.service";
import type { DashboardActivity, DashboardInsights, DashboardMetric, WorkOrderInsight } from "../types";
import { MetricDetailsDialog } from "./MetricDetailsDialog";
import { GenerationFlow } from "./GenerationFlow";

type Range = { from: Date; to: Date };

const number = new Intl.NumberFormat();
const brand = "#b11016";

function currentPayCycle(): Range {
  const today = new Date();
  const startMonth = today.getDate() >= 24 ? today.getMonth() : today.getMonth() - 1;

  return { from: new Date(today.getFullYear(), startMonth, 24), to: today };
}

function formatRange(range: Range) {
  return `${format(range.from, "d MMM yyyy")} – ${format(range.to, "d MMM yyyy")}`;
}

function percent(value: number, total: number) {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

function chartDateLabel(value: string) {
  const dateOnly = value.slice(0, 10);
  const date = new Date(`${dateOnly}T00:00:00`);

  return Number.isNaN(date.getTime()) ? value : format(date, "d MMM");
}

function smoothLinePath(points: Array<{ x: number; y: number }>) {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  return points.slice(1).reduce((path, point, index) => {
    const previous = points[index];
    const controlX = (previous.x + point.x) / 2;
    return `${path} C ${controlX} ${previous.y}, ${controlX} ${point.y}, ${point.x} ${point.y}`;
  }, `M ${points[0].x} ${points[0].y}`);
}

function MetricCard({ label, value, detail, icon: Icon, onClick }: { label: string; value: number; detail: string; icon: typeof QrCode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="group cursor-pointer rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#efc3c6] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#b11016]/30">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">{label}</p>
          <p className="mt-2 text-3xl font-bold tracking-tight text-[#211f20]">{number.format(value)}</p>
        </div>
        <span className="rounded-xl bg-[#fff1f2] p-2.5 text-[#b11016] transition group-hover:bg-[#b11016] group-hover:text-white"><Icon className="h-5 w-5" /></span>
      </div>
      <p className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
        <span>{detail}</span>
        <span className="flex shrink-0 items-center gap-0.5 font-semibold text-[#b11016] opacity-0 transition group-hover:opacity-100">Details <ChevronRight className="h-3.5 w-3.5" /></span>
      </p>
    </button>
  );
}

function SectionTitle({ title, description }: { title: string; description: string }) {
  return <div className="flex items-end justify-between gap-3 px-1 pt-2"><div><h2 className="text-sm font-bold uppercase tracking-wide text-[#b11016]">{title}</h2><p className="text-xs text-slate-500">{description}</p></div></div>;
}

function RangePicker({ value, onChange }: { value: Range; onChange: (range: Range) => void }) {
  const [draft, setDraft] = useState<DateRange | undefined>(value);

  function handleSelection(next: DateRange | undefined) {
    setDraft(next);
    if (next?.from && next.to) onChange({ from: next.from, to: next.to });
  }

  return (
    <Popover>
      <PopoverTrigger className="flex min-w-[208px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-[#efc3c6] bg-[#fff1f2] px-3 py-2.5 text-xs font-bold text-[#b11016] transition hover:bg-[#fee2e2]">
        <CalendarDays className="h-4 w-4" />
        {formatRange(value)}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto border-0 bg-transparent p-0 shadow-none">
        <Calendar
          mode="range"
          captionLayout="dropdown"
          defaultMonth={value.from}
          disabled={{ after: new Date() }}
          selected={draft}
          onSelect={handleSelection}
          classNames={{
            day: "h-8 w-8 text-center text-xs p-0 relative flex items-center justify-center rounded-lg cursor-pointer transition-all hover:bg-[#fff1f2] hover:text-[#b11016]",
            selected: "bg-[#b11016] text-white hover:bg-[#b11016] hover:text-white shadow-md font-bold rounded-lg scale-105 [&>button]:text-white",
            range_start: "bg-[#b11016] text-white rounded-l-lg [&>button]:text-white",
            range_end: "bg-[#b11016] text-white rounded-r-lg [&>button]:text-white",
            range_middle: "bg-[#fff1f2] text-[#b11016] rounded-none [&>button]:text-[#b11016]",
            today: "bg-[#fff1f2] text-[#b11016] border border-[#efc3c6] font-extrabold rounded-lg",
            dropdown: "px-2 py-0.5 rounded-md border border-[#efc3c6] bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#b11016]/10 focus:border-[#b11016] cursor-pointer hover:bg-[#fff1f2] transition-all shadow-sm",
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

type ChartCopy = { id: string; title: string; description: string; legend: string; unit: string; emptyTitle: string; emptyDetail: string };

const SCAN_CHART: ChartCopy = {
  id: "daily-output",
  title: "Daily scanned coupon output",
  description: "Scans completed each day in the selected range.",
  legend: "Daily scans",
  unit: "scanned",
  emptyTitle: "No scanned coupons in this date range.",
  emptyDetail: "No scan output was recorded from",
};

const GENERATION_CHART: ChartCopy = {
  id: "daily-generation",
  title: "Daily coupon generation",
  description: "Coupons generated each day in the selected range.",
  legend: "Daily generation",
  unit: "generated",
  emptyTitle: "No coupons generated in this date range.",
  emptyDetail: "No coupon generation was recorded from",
};

function DailyOutputChart({ data, range, copy = SCAN_CHART }: { data: DashboardInsights["dailyOutput"]; range: Range; copy?: ChartCopy }) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const values = data.map((item) => item.sewing + item.washing + item.finishing);
  const hasOutput = values.some((value) => value > 0);
  const maximum = Math.max(1, ...values);
  const coordinates = values.map((value, index) => ({
    x: 8 + (index / Math.max(values.length - 1, 1)) * 88,
    y: 82 - (value / maximum) * 62,
  }));
  const line = smoothLinePath(coordinates);
  const area = coordinates.length ? `${line} L 96 82 L 8 82 Z` : "";
  const highlightedPoints = new Set([0, values.length - 1, values.indexOf(Math.max(...values))]);
  const labels = data.filter((_, index) => index === 0 || index === data.length - 1 || index % 7 === 0);

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="relative">
          <h2 className="font-semibold text-[#211f20]">{copy.title}</h2>
          <p className="mt-1 text-xs text-slate-500">{copy.description}</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#fff1f2] px-2.5 py-1 text-[11px] font-semibold text-[#b11016]"><i className="h-2 w-2 rounded-full bg-[#b11016]" /> {copy.legend}</span>
      </div>
      {!hasOutput ? <EmptyChart range={range} title={copy.emptyTitle} detail={copy.emptyDetail} /> : <div className="mt-5 grid grid-cols-[32px_1fr] gap-2">
        <div className="flex h-48 flex-col justify-between pb-5 text-right text-[10px] font-medium text-slate-400"><span>{number.format(maximum)}</span><span>{number.format(Math.ceil(maximum / 2))}</span><span>0</span></div>
        <div className="relative">
          <svg viewBox="0 0 104 90" preserveAspectRatio="none" className="h-48 w-full overflow-visible" aria-label={`${copy.title} line chart`} onMouseLeave={() => setHoveredIndex(null)}>
            <defs>
              <linearGradient id={`${copy.id}-area`} x1="0%" x2="0%" y1="0%" y2="100%">
                <stop offset="0%" stopColor="#b11016" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#b11016" stopOpacity="0.01" />
              </linearGradient>
              <linearGradient id={`${copy.id}-line`} x1="0%" x2="100%" y1="0%" y2="0%">
                <stop offset="0%" stopColor="#8f1117" />
                <stop offset="100%" stopColor="#d65a5e" />
              </linearGradient>
            </defs>
            {[20, 51, 82].map((y) => <line key={y} x1="8" x2="96" y1={y} y2={y} stroke="#f1f5f9" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />)}
            <path d={area} fill={`url(#${copy.id}-area)`} />
            <path d={line} fill="none" stroke={`url(#${copy.id}-line)`} strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            {coordinates.map((point, index) => {
              const active = hoveredIndex === index;
              if (!highlightedPoints.has(index) && !active) return <circle key={`${point.x}-${point.y}`} cx={point.x} cy={point.y} r="4" fill="transparent" className="cursor-pointer" onMouseEnter={() => setHoveredIndex(index)} onFocus={() => setHoveredIndex(index)} />;
              return <g key={`${point.x}-${point.y}`} className="cursor-pointer" onMouseEnter={() => setHoveredIndex(index)} onFocus={() => setHoveredIndex(index)}><circle cx={point.x} cy={point.y} r={active ? "4.2" : "3.1"} fill="white" vectorEffect="non-scaling-stroke" /><circle cx={point.x} cy={point.y} r={active ? "2.2" : "1.65"} fill={brand} vectorEffect="non-scaling-stroke" /></g>;
            })}
          </svg>
          {hoveredIndex != null && data[hoveredIndex] && <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg border border-[#efc3c6] bg-white px-3 py-2 text-[11px] shadow-lg" style={{ left: `${(coordinates[hoveredIndex].x / 104) * 100}%`, top: `${(coordinates[hoveredIndex].y / 90) * 100}%` }}><p className="font-bold text-[#211f20]">{chartDateLabel(data[hoveredIndex].date)}</p><p className="text-[#b11016]">{number.format(values[hoveredIndex])} {copy.unit}</p><p className="text-slate-500">S {data[hoveredIndex].sewing} · W {data[hoveredIndex].washing} · F {data[hoveredIndex].finishing}</p></div>}
          <div className="mt-1 flex justify-between text-[10px] text-slate-400">
            {labels.map((item) => <span key={item.date}>{chartDateLabel(item.date)}</span>)}
          </div>
        </div>
      </div>}
    </article>
  );
}

function EmptyChart({ range, title = SCAN_CHART.emptyTitle, detail = SCAN_CHART.emptyDetail }: { range: Range; title?: string; detail?: string }) {
  return <div className="mt-5 flex h-48 flex-col items-center justify-center rounded-xl border border-dashed border-[#efc3c6] bg-[#fffafa] px-6 text-center"><Activity className="h-5 w-5 text-[#b11016]" /><p className="mt-2 text-sm font-semibold text-[#211f20]">{title}</p><p className="mt-1 text-xs text-slate-500">{detail} {formatRange(range)}. Select another range to view activity.</p></div>;
}

function DepartmentMix({ data }: { data: DashboardInsights["departments"] }) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const total = data.reduce((sum, item) => sum + item.scannedCoupons, 0);
  const colors = ["#b11016", "#d65a5e", "#f1c6c8"];
  let cursor = 0;
  const stops = data.map((item, index) => {
    const end = cursor + (total ? (item.scannedCoupons / total) * 100 : 0);
    const stop = `${colors[index]} ${cursor}% ${end}%`;
    cursor = end;
    return stop;
  }).join(", ");

  const hovered = hoveredIndex == null ? null : data[hoveredIndex];
  function selectPieSegment(event: React.MouseEvent<HTMLDivElement>) {
    if (!total) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width / 2;
    const y = event.clientY - rect.top - rect.height / 2;
    const angle = (Math.atan2(y, x) * 180 / Math.PI + 450) % 360;
    let running = 0;
    const index = data.findIndex((item) => {
      running += (item.scannedCoupons / total) * 360;
      return angle <= running;
    });
    setHoveredIndex(index < 0 ? null : index);
  }

  return <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <h2 className="font-semibold text-[#211f20]">Department output mix</h2>
    <p className="mt-1 text-xs text-slate-500">Scanned in the selected tenure out of all coupons on those active work orders.</p>
    <div className="mt-5 flex items-center gap-5">
      <div className="relative"><div onMouseMove={selectPieSegment} onMouseLeave={() => setHoveredIndex(null)} className="grid h-36 w-36 shrink-0 cursor-pointer place-items-center rounded-full" style={{ background: total ? `conic-gradient(${stops})` : "#f1f5f9" }}>
        <div className="grid h-24 w-24 place-items-center rounded-full bg-white text-center"><b className="text-xl text-[#211f20]">{number.format(total)}</b><span className="text-[10px] text-slate-500">scanned</span></div>
      </div>{hovered && <div className="absolute left-1/2 top-0 z-10 w-40 -translate-x-1/2 -translate-y-full rounded-lg border border-[#efc3c6] bg-white px-3 py-2 text-[11px] shadow-lg"><p className="font-bold capitalize text-[#211f20]">{hovered.department}</p><p className="text-[#b11016]">{number.format(hovered.scannedCoupons)} scanned</p><p className="text-slate-500">{number.format(hovered.scannedCoupons)} / {number.format(hovered.generatedCoupons)} coupons</p></div>}</div>
      <div className="min-w-0 flex-1 space-y-3">
        {data.map((item, index) => <div key={item.department} onMouseEnter={() => setHoveredIndex(index)} onMouseLeave={() => setHoveredIndex(null)} className="flex cursor-pointer items-center justify-between gap-2 rounded px-1 py-0.5 text-xs hover:bg-[#fff1f2]"><span className="flex items-center gap-2 capitalize text-slate-600"><i className="h-2.5 w-2.5 rounded-full" style={{ background: colors[index] }} />{item.department}</span><b className="text-[#211f20]">{number.format(item.scannedCoupons)} / {number.format(item.generatedCoupons)}</b></div>)}
      </div>
    </div>
  </article>;
}

function Pipeline({ data }: { data: DashboardInsights }) {
  const scanCompletion = percent(data.scannedCoupons, data.generatedCoupons);
  return <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold text-[#211f20]">Coupon completion</h2><p className="mt-1 text-xs text-slate-500">Selected-tenure scans out of total coupons for the active work orders.</p></div><PackageCheck className="h-5 w-5 text-[#b11016]" /></div>
    <div className="mt-7 flex h-4 overflow-hidden rounded-full bg-slate-100">
      <span className="bg-[#b11016]" style={{ width: `${scanCompletion}%` }} />
    </div>
    <div className="mt-5 grid grid-cols-3 gap-2 text-center">
      {[['Total coupons', data.generatedCoupons, '#211f20'], ['Scanned', data.scannedCoupons, '#b11016'], ['Completed W/O', data.completedWorkOrders, '#d65a5e']].map(([label, value, color]) => <div key={String(label)}><p className="text-[11px] text-slate-500">{label}</p><b className="text-base" style={{ color: String(color) }}>{number.format(Number(value))}</b></div>)}
    </div>
  </article>;
}

/** Share of a work order's coupons that are scanned, clamped to 0–100. */
function scanPercent(scanned: number, total: number): number {
  return total > 0 ? Math.min(100, Math.max(0, (scanned / total) * 100)) : 0;
}

function Backlog({ items, title = "Work-order scan output", description = "Selected-tenure scans / total coupons by work order." }: { items: WorkOrderInsight[]; title?: string; description?: string }) {
  return <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
    <div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold text-[#211f20]">{title}</h2><p className="mt-1 text-xs text-slate-500">{description}</p></div><ClipboardList className="h-5 w-5 text-[#b11016]" /></div>
    <div className="mt-5 space-y-4">
      {items.slice(0, 5).map((item) => <div key={`${item.department}-${item.workOrder}`}><div className="mb-1.5 flex items-center justify-between gap-3 text-xs"><span className="font-semibold text-[#211f20]">{item.workOrder}</span><span className="text-slate-500">{number.format(item.scannedCoupons)} / {number.format(item.generatedCoupons)} scanned</span></div><div className="h-2 overflow-hidden rounded-full bg-[#fff1f2]"><div className="h-full rounded-full bg-[#b11016]" style={{ width: `${scanPercent(item.scannedCoupons, item.generatedCoupons)}%` }} /></div></div>)}
      {items.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No work orders have scanned coupons yet.</p>}
    </div>
  </article>;
}

function ActivityFeed({ activities, title = "Coupon activity", description = "Most recent scans in the selected tenure.", emptyText = "No scan activity exists in this date range." }: { activities: DashboardActivity[]; title?: string; description?: string; emptyText?: string }) {
  return <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-center justify-between"><div><h2 className="font-semibold text-[#211f20]">{title}</h2><p className="mt-1 text-xs text-slate-500">{description}</p></div><Activity className="h-5 w-5 text-[#b11016]" /></div><div className="mt-4 divide-y divide-slate-100">{activities.slice(0, 6).map((item) => <div key={item.id} className="flex items-center gap-3 py-3"><span className="rounded-full bg-[#fff1f2] p-2 text-[#b11016]">{item.type === "scan" ? <CheckCircle2 className="h-3.5 w-3.5" /> : <QrCode className="h-3.5 w-3.5" />}</span><p className="min-w-0 flex-1 truncate text-sm text-[#211f20]"><b className="capitalize">{item.department}</b> · {item.type === "scan" ? "Coupon scanned" : `${item.couponCount ?? 0} coupons generated`} · {item.workOrder}</p><time className="shrink-0 text-[11px] text-slate-400">{format(new Date(item.occurredAt), "d MMM, HH:mm")}</time></div>)}{activities.length === 0 && <p className="py-8 text-center text-sm text-slate-500">{emptyText}</p>}</div></article>;
}

export function DashboardView() {
  const [range, setRange] = useState<Range>(currentPayCycle);
  const [data, setData] = useState<DashboardInsights | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchDashboardInsights(range.from, range.to).then((result) => { if (active) { setData(result); setError(null); } }).catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : "Unable to load dashboard insights."); });
    return () => { active = false; };
  }, [range]);

  const attentionItems = useMemo(() => data?.workOrders.filter((item) => item.scannedCoupons > 0).slice(0, 5) ?? [], [data]);
  const [openMetric, setOpenMetric] = useState<DashboardMetric | null>(null);

  function handleRangeChange(nextRange: Range) {
    setRange((currentRange) => (
      currentRange.from.getTime() === nextRange.from.getTime() && currentRange.to.getTime() === nextRange.to.getTime()
        ? currentRange
        : nextRange
    ));
  }

  if (!data && error) return <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-[#efc3c6] bg-white px-6 text-center"><AlertTriangle className="h-7 w-7 text-[#b11016]" /><p className="mt-3 font-semibold text-[#211f20]">Dashboard insights could not be loaded.</p><p className="mt-1 text-sm text-slate-500">{error}</p></div>;
  if (!data) return <div className="flex min-h-[420px] items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm text-slate-500"><Loader2 className="mr-2 h-5 w-5 animate-spin text-[#b11016]" /> Loading production insights…</div>;

  const metricValues: Record<DashboardMetric, number> = {
    total: data.generatedCoupons,
    scanned: data.scannedCoupons,
    completed: data.completedWorkOrders,
    pending: data.pendingCoupons,
  };

  return <main data-client-brand className="mx-auto max-w-[1440px] space-y-5 px-4 pb-8 pt-4 sm:px-6">
    <header className="flex flex-col gap-4 rounded-2xl border border-[#efc3c6] bg-white p-5 shadow-sm lg:flex-row lg:items-center lg:justify-between">
      <div><p className="text-xs font-bold uppercase tracking-wide text-[#b11016]">IndusPlus production dashboard</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-[#211f20]">Coupon performance</h1><p className="mt-1 text-sm text-slate-500">A live consolidated view of Sewing, Washing and Finishing.</p></div>
      <RangePicker value={range} onChange={handleRangeChange} />
    </header>
    {error && <div className="flex items-center gap-2 rounded-xl border border-[#efc3c6] bg-[#fff1f2] px-4 py-3 text-sm text-[#b11016]"><AlertTriangle className="h-4 w-4" />{error}</div>}
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <MetricCard label="Total coupons" value={data.generatedCoupons} detail="For work orders active in selected tenure" icon={QrCode} onClick={() => setOpenMetric("total")} />
      <MetricCard label="Scanned" value={data.scannedCoupons} detail={`${number.format(data.scannedCoupons)} / ${number.format(data.generatedCoupons)} coupons scanned`} icon={CheckCircle2} onClick={() => setOpenMetric("scanned")} />
      <MetricCard label="Completed W/O" value={data.completedWorkOrders} detail="Work orders now fully scanned" icon={PackageCheck} onClick={() => setOpenMetric("completed")} />
      <MetricCard label="Pending" value={data.pendingCoupons} detail={`${number.format(data.pendingCoupons)} currently awaiting scan`} icon={Activity} onClick={() => setOpenMetric("pending")} />
    </section>
    <MetricDetailsDialog metric={openMetric} data={data} value={openMetric ? metricValues[openMetric] : 0} onClose={() => setOpenMetric(null)} />
    <SectionTitle title="Scanning flow" description="Scans recorded in the selected tenure." />
    <section className="grid gap-5 xl:grid-cols-[1.45fr_0.95fr]"><DailyOutputChart data={data.dailyOutput} range={range} /><DepartmentMix data={data.departments} /></section>
    <section className="grid gap-5 xl:grid-cols-2"><Pipeline data={data} /><Backlog items={data.workOrders} /></section>
    <section className="grid gap-5 xl:grid-cols-[1.35fr_0.95fr]"><ActivityFeed activities={data.recentActivities} /><Backlog items={attentionItems} title="Top work-order scan output" description="The five work orders with the most scans in the selected tenure." /></section>
    {data.generation && <>
      <SectionTitle title="Generation flow" description="Coupons generated in the selected tenure." />
      <section className="grid gap-5 xl:grid-cols-[1.45fr_0.95fr]"><DailyOutputChart data={data.generation.daily} range={range} copy={GENERATION_CHART} /><GenerationFlow data={data.generation} /></section>
      <ActivityFeed activities={data.generation.recent} title="Recent coupon generation" description="Latest work orders with coupons generated in the selected tenure." emptyText="No coupons were generated in this date range." />
    </>}
  </main>;
}
