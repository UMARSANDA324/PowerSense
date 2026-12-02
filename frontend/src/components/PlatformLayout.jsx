import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { 
  Shield, 
  Settings, 
  LogOut, 
  User, 
  Menu, 
  X,
  Gauge,
  Building2,
  BarChart3,
  Sliders,
  Lock,
  MessageSquare
} from "lucide-react";

import nikolaLogo from "../assets/images/nikola.jpeg";

/**
 * Dedicated Layout Component for Platform Owner (Task 5)
 */
const PlatformLayout = ({ activeTab, setActiveTab, children }) => {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Development-only mount logging (Task 11)
  useEffect(() => {
    if (import.meta.env.DEV) {
      console.log("Platform Layout Mounted");
    }
  }, []);

  const handleLogoutClick = () => {
    logout();
    if (import.meta.env.DEV) {
      console.log("Platform Owner Logout Triggered");
    }
    navigate("/login");
  };

  const navItems = [
    { id: "dashboard", icon: <Gauge size={20} />, label: "Dashboard" },
    { id: "companies", icon: <Building2 size={20} />, label: "Companies" },
    { id: "communication", icon: <MessageSquare size={20} />, label: "Internal Communication" },
    { id: "analytics", icon: <BarChart3 size={20} />, label: "Global Analytics" },
    { id: "operations", icon: <Sliders size={20} />, label: "Platform Operations" },
    { id: "security", icon: <Lock size={20} />, label: "Security" },
    { id: "settings", icon: <Settings size={20} />, label: "Settings" },
    { id: "profile", icon: <User size={20} />, label: "Profile" },
  ];

  // Header title: Nikola Platform, Badge: Platform Owner, Logged-in user: UMAR SANDA
  const loggedInUserName = user?.fullName?.toUpperCase() || "UMAR SANDA";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row font-sans">
      {/* Mobile Header */}
      <div className="md:hidden bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between z-30 sticky top-0 shadow-sm">
        <div className="flex items-center gap-2.5 min-w-0">
          <img src={nikolaLogo} alt="Nikola Logo" className="w-8 h-8 flex-shrink-0 object-contain rounded-xl" />
          <span className="font-black text-base text-slate-900 tracking-tight truncate">Nikola</span>
        </div>
        <button
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          className="w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-xl bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors"
          aria-label="Toggle Menu"
        >
          {isMobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
      </div>

      {/* Mobile backdrop overlay — tap to close sidebar */}
      {isMobileMenuOpen && (
        <div
          className="md:hidden fixed inset-0 z-10 bg-black/40 backdrop-blur-sm"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar */}
      <aside className={`
        fixed inset-y-0 left-0 transform ${isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"}
        md:relative md:translate-x-0 transition-transform duration-300 ease-in-out
        w-72 bg-white border-r border-slate-200/80 p-6 flex flex-col z-20 h-screen md:sticky md:top-0 shadow-sm
      `}>
        {/* Brand Header */}
        <div className="hidden md:flex items-center gap-3 mb-8">
          <img src={nikolaLogo} alt="Nikola Logo" className="w-9 h-9 object-contain rounded-xl" />
          <div>
            <h2 className="font-black text-xl text-slate-900 tracking-tight leading-none">Nikola</h2>
          </div>
        </div>

        {/* Sidebar Nav Links */}
        <nav className="space-y-1.5 flex-1 overflow-y-auto pr-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setActiveTab(item.id);
                navigate(`/platform-owner/${item.id}`);
                setIsMobileMenuOpen(false);
              }}
              className={`
                w-full flex items-center gap-3.5 px-4 py-3 rounded-xl font-bold transition-all text-sm
                ${activeTab === item.id
                  ? "bg-slate-900 text-white shadow-sm"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100/80"
                }
              `}
            >
              {item.icon}
              {item.label}
            </button>
          ))}

          <button
            onClick={handleLogoutClick}
            className="w-full flex items-center gap-3.5 px-4 py-3 rounded-xl font-bold text-red-600 hover:text-red-700 hover:bg-red-50 transition-all text-sm mt-6 border-t border-slate-100 pt-4"
          >
            <LogOut size={20} />
            Logout
          </button>
        </nav>

        {/* Bottom Status Indicator (Matching Mockup) */}
        <div className="mt-auto pt-6 border-t border-slate-100">
          <div className="flex items-center gap-2.5 px-1 py-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse flex-shrink-0" />
            <div>
              <p className="text-xs font-bold text-slate-800 leading-tight">Platform secure</p>
              <p className="text-[11px] font-medium text-slate-400 leading-tight mt-0.5">All systems operational</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Container */}
      <div className="flex-1 flex flex-col min-w-0 bg-[#f8fafc]">
        {/* Content View */}
        <main className="flex-1 p-5 md:p-8 lg:p-10 overflow-y-auto">
          {children}
        </main>
      </div>
    </div>
  );
};

export default PlatformLayout;
