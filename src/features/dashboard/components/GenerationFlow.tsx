import { ArrowRight, CheckCircle2, Hourglass, QrCode } from "lucide-react";
import type { GenerationInsight } from "../types";

const number = new Intl.NumberFormat();

function percent(value: number, total: number) {
  return total > 0 ? Math.round((value / total) * 100) : 0;
}

// Generated → Scanned → Awaiting scan for coupons generated in the tenure,
// then the same split per department. Pure presentation — no state.
export function GenerationFlow({ data }: { data: GenerationInsight }) {
  const steps = [
    { label: "Generated", value: data.generatedCoupons, share: 100, icon: QrCode, note: `${number.format(data.workOrders)} work orders` },
    { label: "Scanned", value: data.scannedCoupons, share: percent(data.scannedCoupons, data.generatedCoupons), icon: CheckCircle2, note: "of generated" },
    { label: "Awaiting scan", value: data.pendingCoupons, share: percent(data.pendingCoupons, data.generatedCoupons), icon: Hourglass, note: "of generated" },
  ];

  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-[#211f20]">Coupon generation flow</h2>
          <p className="mt-1 text-xs text-slate-500">Coupons generated in the selected tenure and how far they have moved since.</p>
        </div>
        <QrCode className="h-5 w-5 text-[#b11016]" />
      </div>

      <div className="mt-5 grid items-stretch gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr]">
        {steps.map((step, index) => (
          <div key={step.label} className="contents">
            {index > 0 && (
              <div className="hidden items-center justify-center text-[#efc3c6] sm:flex">
                <ArrowRight className="h-5 w-5" />
              </div>
            )}
            <div className={`rounded-xl border p-3 ${index === 0 ? "border-[#b11016] bg-[#b11016] text-white" : "border-[#efc3c6] bg-[#fffafa]"}`}>
              <div className="flex items-center justify-between">
                <span className={`text-[11px] font-semibold ${index === 0 ? "text-white/80" : "text-slate-500"}`}>{step.label}</span>
                <step.icon className={`h-4 w-4 ${index === 0 ? "text-white" : "text-[#b11016]"}`} />
              </div>
              <p className={`mt-1.5 text-2xl font-bold tracking-tight ${index === 0 ? "text-white" : "text-[#211f20]"}`}>{number.format(step.value)}</p>
              <p className={`text-[10px] ${index === 0 ? "text-white/75" : "text-slate-500"}`}>
                {index === 0 ? step.note : `${step.share}% ${step.note}`}
              </p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 space-y-3.5">
        {data.departments.map((item) => {
          const scannedShare = percent(item.scannedCoupons, item.generatedCoupons);
          return (
            <div key={item.department}>
              <div className="mb-1.5 flex items-center justify-between gap-3 text-xs">
                <span className="font-semibold capitalize text-[#211f20]">{item.department}</span>
                <span className="text-slate-500">
                  {number.format(item.generatedCoupons)} generated · {number.format(item.workOrders)} W/O
                </span>
              </div>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-100" title={`${scannedShare}% scanned`}>
                <span className="bg-[#b11016] transition-all" style={{ width: `${scannedShare}%` }} />
                <span className="bg-[#f1c6c8] transition-all" style={{ width: `${item.generatedCoupons > 0 ? 100 - scannedShare : 0}%` }} />
              </div>
            </div>
          );
        })}
        <div className="flex items-center gap-4 pt-1 text-[11px] text-slate-500">
          <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-[#b11016]" /> Scanned</span>
          <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-[#f1c6c8]" /> Awaiting scan</span>
        </div>
      </div>
    </article>
  );
}
