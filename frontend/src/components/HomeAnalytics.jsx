import { ShieldAlert, FileText } from "lucide-react";
import { useDashboard } from "../context/DashboardProvider";
import { SkeletonGrid } from "./SkeletonLoader";

const HomeAnalytics = ({ user, userFeeder }) => {
  const { dashboardData, isDashboardLoading } = useDashboard();

  if (isDashboardLoading) {
    return <SkeletonGrid count={2} />;
  }

  return (
    <div className="grid grid-cols-2 gap-4">
      {/* Reports Today */}
      <div className="bg-white border border-slate-100 rounded-3xl p-5 shadow-sm flex flex-col justify-between">
        <div className="text-blue-600 bg-blue-50 p-2.5 rounded-xl self-start">
          <FileText size={18} />
        </div>
        <div className="mt-3">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Reports Today</span>
          <span className="text-xl font-black text-slate-900">
            {dashboardData?.recentReportsCount || 0}
          </span>
        </div>
      </div>

      {/* Outages Today */}
      <div className="bg-white border border-slate-100 rounded-3xl p-5 shadow-sm flex flex-col justify-between">
        <div className="text-red-600 bg-red-50 p-2.5 rounded-xl self-start">
          <ShieldAlert size={18} />
        </div>
        <div className="mt-3">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest block">Outages Today</span>
          <span className="text-xl font-black text-slate-900">
            {dashboardData?.outagesTodayCount ?? dashboardData?.activeOutagesCount ?? 0}
          </span>
        </div>
      </div>
    </div>
  );
};

export default HomeAnalytics;
