import CompanyMessagingModule from "../components/CompanyMessagingModule";
import {useAuth} from "../context/AuthContext";
import { lazy, Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import Home from "../pages/Home.jsx";
import { ProtectedRoute } from "../components/ProtectedRoute.jsx";

// Route-level Code Splitting for Core Web Vitals (LCP & TBT Optimization)
const Profile = lazy(() => import("../pages/Profile.jsx"));
const NotificationSettings = lazy(() => import("../pages/NotificationSettings.jsx"));
const AdminDashboard = lazy(() => import("../pages/AdminDashboard.jsx"));
const Status = lazy(() => import("../pages/Status.jsx"));
const AllStatus = lazy(() => import("../pages/AllStatus.jsx"));
const PowerHistory = lazy(() => import("../pages/PowerHistory.jsx"));
const ReportIssue = lazy(() => import("../pages/ReportIssue.jsx"));
const Register = lazy(() => import("../pages/Register.jsx"));
const Login = lazy(() => import("../pages/Login.jsx"));
const ForgotPassword = lazy(() => import("../pages/ForgotPassword.jsx"));
const Dashboard = lazy(() => import("../pages/Dashboard.jsx"));
const AIDashboard = lazy(() => import("../pages/AIDashboard.jsx"));
const DeleteAccount = lazy(() => import("../pages/DeleteAccount.jsx"));
const AboutUs = lazy(() => import("../pages/AboutUs.jsx"));
const SuperAdminDashboard = lazy(() => import("../pages/SuperAdminDashboard.jsx"));
const PlatformOwnerPortal = lazy(() => import("../pages/PlatformOwnerPortal.jsx"));
const ReferralRedirect = lazy(() => import("../pages/ReferralRedirect.jsx"));

const RouteLoadingFallback = () => (
  <div className="min-h-[50vh] flex items-center justify-center">
    <div className="w-8 h-8 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
  </div>
);

function SupportPage(){const {user}=useAuth();return <CompanyMessagingModule currentUser={user} support/>;}
const AppRoutes = () => (
  <Suspense fallback={<RouteLoadingFallback />}>
    <Routes>
      {/* Public routes */}
      <Route path="/" element={<Home />} />
      <Route path="/delete-account" element={<DeleteAccount />} />
      <Route path="/about-us" element={<AboutUs />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/all-status" element={<AllStatus />} />
      <Route path="/status" element={<PowerHistory />} />
      <Route path="/history" element={<PowerHistory />} />
      <Route path="/status/diagnostics" element={<Status />} />

      {/* User protected routes */}
      <Route path="/profile" element={
        <ProtectedRoute>
          <Profile />
        </ProtectedRoute>
      } />
      <Route path="/notification-settings" element={
        <ProtectedRoute>
          <NotificationSettings />
        </ProtectedRoute>
      } />
      <Route path="/report-issue" element={
        <ProtectedRoute>
          <ReportIssue />
        </ProtectedRoute>
      } />
      <Route path="/provider-support" element={<ProtectedRoute allowedRoles={["user","super-admin","company-super-admin"]}><SupportPage/></ProtectedRoute>}/>
      <Route path="/dashboard" element={
        <ProtectedRoute allowedRoles={["user", "admin", "super-admin", "company-super-admin", "regional-admin"]}>
          <Dashboard />
        </ProtectedRoute>
      } />

      {/* Admin protected routes */}
      <Route path="/admin-dashboard" element={
        <ProtectedRoute allowedRoles={["admin", "super-admin", "company-super-admin", "regional-admin"]}>
          <AdminDashboard />
        </ProtectedRoute>
      } />
      <Route path="/ai-dashboard" element={
        <ProtectedRoute allowedRoles={["admin", "super-admin", "company-super-admin", "regional-admin"]}>
          <AIDashboard />
        </ProtectedRoute>
      } />

      {/* Super Admin protected routes */}
      <Route path="/super-admin-dashboard" element={
        <ProtectedRoute allowedRoles={["super-admin", "company-super-admin"]}>
          <SuperAdminDashboard />
        </ProtectedRoute>
      } />

      {/* Platform Owner protected routes */}
      <Route path="/platform-owner" element={
        <ProtectedRoute allowedRoles={["platform-owner"]}>
          <PlatformOwnerPortal />
        </ProtectedRoute>
      } />
      <Route path="/platform-owner/:tab" element={
        <ProtectedRoute allowedRoles={["platform-owner"]}>
          <PlatformOwnerPortal />
        </ProtectedRoute>
      } />

      <Route path="/r/:referralCode" element={<ReferralRedirect />} />
      <Route path="*" element={<Home />} />
    </Routes>
  </Suspense>
);

export default AppRoutes;
