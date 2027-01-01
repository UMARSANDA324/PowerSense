import { useState, useEffect, useMemo } from "react";
import { User, Settings, Shield, Bell, HelpCircle, LogOut, ChevronRight, MapPin, Smartphone, Mail, Edit3, X, Loader2, CheckCircle2, Copy, Share2, Users, MousePointerClick, UserCheck, UserPlus, Building2, Zap } from "lucide-react";
import { getCurrentUser, logout, updateProfile, getCurrentUserFromApi, getMyReferralInfo, getMyProvider } from "../services/authService";
import { useNavigate } from "react-router-dom";
import locationService from "../services/locationService";

const Profile = () => {
    const navigate = useNavigate();
    const [user, setUser] = useState(getCurrentUser());
    const [isEditing, setIsEditing] = useState(false);
    const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
    const [locations, setLocations] = useState({ states: [], lgas: [], wards: [], feeders: [] });
    const [isLocLoading, setIsLocLoading] = useState(true);
    const [referralInfo, setReferralInfo] = useState(null);
    const [copySuccess, setCopySuccess] = useState(false);
    const [copyError, setCopyError] = useState("");

    const normalizePhoneInput = (input) => {
        const digits = (input || "").toString().replace(/\D/g, "");
        if (!digits) return "";
        // Convert international +234... or 234... to local 0xxxxxxxxxx
        if (digits.startsWith("234") && digits.length >= 12) {
            return "0" + digits.slice(3);
        }
        if (digits.length === 10) {
            // e.g., 8012345678 -> 08012345678
            return "0" + digits;
        }
        if (digits.length === 11) return digits;
        return digits; // fallback (partial input)
    };

    const [formData, setFormData] = useState({
        fullName: user?.fullName || "",
        email: user?.email || "",
        phone: normalizePhoneInput(user?.phone || ""),
        state: user?.state || "",
        lga: user?.lga || "",
        ward: user?.ward || "",
        password: "",
        currentPassword: "",
        notificationPreference: user?.notificationPreference || "push",
        businessModeEnabled: user?.businessModeEnabled || false,
        businessType: user?.businessType || "retail"
    });

    // Update formData if user object changes (e.g. after profile edit)
    useEffect(() => {
        if (user) {
            setFormData(prev => ({
                ...prev,
                fullName: user.fullName || "",
                email: user.email || "",
                phone: normalizePhoneInput(user.phone || ""),
                state: user.state || "",
                lga: user.lga || "",
                ward: user.ward || "",
                notificationPreference: user.notificationPreference || "push",
                businessModeEnabled: user.businessModeEnabled || false,
                businessType: user.businessType || "retail"
            }));
        }
    }, [user]);

    // Refresh user data from server on mount
    useEffect(() => {
        const fetchProfile = async () => {
            try {
                const updatedUser = await getCurrentUserFromApi(); 
                if (updatedUser) {
                    setUser(updatedUser);
                    localStorage.setItem("user", JSON.stringify(updatedUser));
                    // Sync provider from refreshed user
                    if (updatedUser.company) setProvider(updatedUser.company);
                }
            } catch (err) {
                console.error("Failed to sync profile with server", err);
            }
        };
        fetchProfile();
    }, []);

    useEffect(() => {
        const fetchReferralInfo = async () => {
            try {
                const data = await getMyReferralInfo();
                setReferralInfo(data);
            } catch (err) {
                console.warn("Failed to load referral info", err);
            }
        };
        fetchReferralInfo();

        // Fetch provider from dedicated endpoint (authoritative)
        const fetchProvider = async () => {
            try {
                const prov = await getMyProvider();
                if (prov) setProvider(prov);
            } catch (err) {
                console.warn("Failed to load provider info", err);
            }
        };
        fetchProvider();

        const handleLogoUpdate = (e) => {
            if (e.detail?.company) {
                setProvider(prev => ({ ...(prev || {}), ...e.detail.company, logo: e.detail.logo }));
            } else if (e.detail?.logo !== undefined) {
                setProvider(prev => ({ ...(prev || {}), logo: e.detail.logo }));
            }
        };
        window.addEventListener("company-logo-updated", handleLogoUpdate);
        return () => window.removeEventListener("company-logo-updated", handleLogoUpdate);
    }, []);

    // Fetch locations
    useEffect(() => {
        const fetchLocs = async () => {
            try {
                const data = await locationService.getAll();
                setLocations(data);
            } catch (err) {
                console.error("Failed to fetch locations", err);
            } finally {
                setIsLocLoading(false);
            }
        };
        fetchLocs();
    }, []);

    // Filter selectable states based on company coverage (if applicable)
    const selectableStates = useMemo(() => {
        const allStates = locations.states || [];
        const coverage = user?.company?.coverageStates;
        if (coverage && Array.isArray(coverage) && coverage.length > 0) {
            const coverageNames = coverage.map(c => (typeof c === "string" ? c.toLowerCase() : (c.name || "").toLowerCase()));
            const filtered = allStates.filter(st => coverageNames.includes((st.name || "").toLowerCase()));
            if (filtered.length > 0) return filtered;
        }
        return allStates;
    }, [locations.states, user?.company?.coverageStates]);

    // Filter LGAs by selected state
    const filteredLgas = useMemo(() => {
        if (!formData.state) return [];
        return (locations.lgas || [])
            .filter(l => {
                const sName = typeof l.state === "object" ? l.state?.name : l.state;
                return (sName || "").toLowerCase() === formData.state.toLowerCase();
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [locations.lgas, formData.state]);

    // Filter Wards/Areas by selected LGA
    const filteredWards = useMemo(() => {
        if (!formData.lga) return [];
        return (locations.wards || [])
            .filter(w => {
                const lName = typeof w.lga === "object" ? w.lga?.name : w.lga;
                return (lName || "").toLowerCase() === formData.lga.toLowerCase();
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [locations.wards, formData.lga]);

    const [isLoading, setIsLoading] = useState(false);
    const [message, setMessage] = useState({ text: "", type: "" });
    const [phoneError, setPhoneError] = useState("");
    const [provider, setProvider] = useState(user?.company || null);

    const handleLogout = () => {
        setShowLogoutConfirm(true);
    };

    const confirmLogout = () => {
        logout();
        navigate("/login");
    };

    const handleCopyReferralLink = async () => {
        if (!referralInfo?.referralPath) return;
        const fullLink = `${window.location.origin}${referralInfo.referralPath}`;
        setCopyError("");
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(fullLink);
            } else {
                throw new Error("Clipboard API unavailable");
            }
            setCopySuccess(true);
            setTimeout(() => setCopySuccess(false), 2000);
        } catch {
            try {
                const textarea = document.createElement("textarea");
                textarea.value = fullLink;
                textarea.setAttribute("readonly", "");
                textarea.style.position = "absolute";
                textarea.style.left = "-9999px";
                document.body.appendChild(textarea);
                textarea.select();
                const copied = document.execCommand("copy");
                document.body.removeChild(textarea);
                if (!copied) throw new Error("Copy command failed");
                setCopySuccess(true);
                setTimeout(() => setCopySuccess(false), 2000);
            } catch {
                setCopySuccess(false);
                setCopyError("Unable to copy automatically. Please copy the link manually.");
                setTimeout(() => setCopyError(""), 4000);
            }
        }
    };

    const handleShareReferralLink = async () => {
        if (!referralInfo?.referralPath) return;
        const fullLink = `${window.location.origin}${referralInfo.referralPath}`;
        if (navigator.share) {
            try {
                await navigator.share({
                    title: "Join Nikola",
                    text: "Track your power supply with Nikola! Join using my referral link:",
                    url: fullLink
                });
            } catch (err) {
                if (err.name !== "AbortError") handleCopyReferralLink();
            }
        } else {
            handleCopyReferralLink();
        }
    };

    // Helper to get initials (e.g., "Abba Adamu" -> "AA")
    const getInitials = (name) => {
        if (!name) return "U";
        return name.split(" ").map(n => n[0]).join("").substring(0, 2).toUpperCase();
    };

    const handleChange = (e) => {
        const { name, value, type, checked } = e.target;

        if (name === "businessModeEnabled") {
            setFormData({ ...formData, [name]: checked });
            return;
        }

        // Phone number validation
        if (name === "phone") {
            // Only allow numbers and max 11
            const onlyNumbers = value.replace(/\D/g, "");
            const trimmed = onlyNumbers.slice(0, 11);
            if (trimmed.length > 11) {
                setPhoneError("Phone number must be exactly 11 digits");
                return;
            }

            if (trimmed.length > 0 && trimmed.length < 11) {
                setPhoneError(`${trimmed.length}/11 digits`);
            } else if (trimmed.length === 11) {
                setPhoneError("");
            } else {
                setPhoneError("");
            }

            setFormData({ ...formData, [name]: trimmed });
        } else {
            setFormData({ ...formData, [name]: value });
        }
    };

    const handleSaveProfile = async (e) => {
        e.preventDefault();

        // Normalize phone before validation/submission
        const normalizePhoneForSubmit = (input) => {
            const digits = (input || "").toString().replace(/\D/g, "");
            if (!digits) return "";
            if (digits.startsWith("234") && digits.length >= 12) return "0" + digits.slice(3);
            if (digits.length === 10) return "0" + digits;
            return digits;
        };

        const normalizedPhone = normalizePhoneForSubmit(formData.phone);

        // Validate phone number if provided
        if (formData.phone && normalizedPhone.length !== 11) {
            setMessage({
                text: "Phone number must be exactly 11 digits",
                type: "error"
            });
            return;
        }

        setIsLoading(true);
        setMessage({ text: "", type: "" });

        // Auto-detect feeder based on ward/area
        let detectedFeeder = user?.feeder || "Unknown Feeder";
        if (formData.ward) {
            const wardObj = locations.wards.find(w => w.name === formData.ward);
            if (wardObj) {
                const feederObj = locations.feeders.find(f => 
                    f.wards && Array.isArray(f.wards) && f.wards.some(w => (w._id || w) === wardObj._id)
                );
                if (feederObj) detectedFeeder = feederObj.name;
            }

        }

        try {
            // Remove password if it is empty so we don't accidentally update it to empty
            const dataToUpdate = { 
                ...formData,
                feeder: detectedFeeder,
                businessModeEnabled: formData.businessModeEnabled,
                businessType: formData.businessType,
            };
            if (!dataToUpdate.password) delete dataToUpdate.password;
            if (!dataToUpdate.password && formData.email === user?.email) delete dataToUpdate.currentPassword;

            // Ensure phone saved in normalized local format (0xxxxxxxxxx)
            if (dataToUpdate.phone) dataToUpdate.phone = normalizedPhone;

            const updatedData = await updateProfile(dataToUpdate);
            setUser(getCurrentUser()); // Refresh user object from localStorage
            setMessage({ text: "Profile updated successfully!", type: "success" });

            // Auto close after 2 seconds
            setTimeout(() => {
                setIsEditing(false);
                setMessage({ text: "", type: "" });
                setFormData({ ...formData, password: "", currentPassword: "" }); // Reset password field
            }, 2000);
        } catch (error) {
            setMessage({
                text: error.response?.data?.message || "Failed to update profile",
                type: "error"
            });
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="min-h-screen bg-[#F0F6FF] pb-24 relative">

            {/* ── SECTION 1: Profile Identity Card ── */}
            <div className="bg-white border-b border-gray-100 px-6 pt-16 pb-10">
                <div className="max-w-2xl mx-auto flex flex-col items-center gap-5 text-center relative">
                    {/* Edit Profile trigger */}
                    <button
                        onClick={() => setIsEditing(true)}
                        className="absolute right-0 top-0 flex items-center gap-1.5 px-3 py-2 text-blue-600 font-bold text-xs hover:bg-blue-50 rounded-xl transition-all active:scale-95 uppercase tracking-widest"
                    >
                        <Edit3 size={14} />
                        Edit
                    </button>

                    {/* Avatar with active indicator */}
                    <div className="relative">
                        <div className="w-20 h-20 bg-gradient-to-br from-blue-600 to-blue-700 rounded-[2rem] flex items-center justify-center text-white text-3xl font-black shadow-xl shadow-blue-200">
                            {getInitials(user?.fullName)}
                        </div>
                        <div className="absolute -bottom-1 -right-1 w-6 h-6 bg-green-500 border-4 border-white rounded-full" title="Active" />
                    </div>

                    {/* Name & Role */}
                    <div className="space-y-1">
                        <h1 className="text-2xl font-black text-gray-900 leading-tight">{user?.fullName || "Guest User"}</h1>
                        <p className="text-gray-400 text-xs font-black uppercase tracking-widest">
                            {user
                                ? (user.role === "platform-owner" ? "Platform Owner"
                                    : user.role === "company-super-admin" ? "Company Super Admin"
                                    : user.role === "admin" || user.role === "regional-admin" ? "Area Administrator"
                                    : "Verified User")
                                : "Not Logged In"}
                        </p>
                    </div>

                    {/* Provider Identity — derived from backend, not hardcoded */}
                    {user && user.role !== "platform-owner" && (
                        <div className="w-full max-w-sm bg-blue-50 border border-blue-100 rounded-2xl px-4 py-3 flex items-center gap-3">
                            {/* Logo or fallback icon */}
                            {provider?.logo ? (
                                <img
                                    key={provider.logo}
                                    src={provider.logo}
                                    alt={provider.name}
                                    className="h-8 w-auto max-w-[64px] object-contain rounded-lg flex-shrink-0"
                                    onError={(e) => { e.target.style.display = "none"; if (e.target.nextSibling) e.target.nextSibling.style.display = "flex"; }}
                                />
                            ) : null}
                            <div
                                className={`w-9 h-9 rounded-xl bg-blue-600 items-center justify-center flex-shrink-0 ${provider?.logo ? "hidden" : "flex"}`}
                            >
                                <Zap size={18} className="text-white" />
                            </div>
                            <div className="text-left min-w-0">
                                <p className="text-[10px] font-black text-blue-500 uppercase tracking-widest">Electricity Provider</p>
                                <p className="text-sm font-black text-blue-900 truncate">
                                    {provider?.name || "Loading…"}
                                </p>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <main className="max-w-2xl mx-auto px-4 mt-5 space-y-4">

                {/* ── SECTION 2: Account Information Card ── */}
                <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
                    <div className="px-5 pt-5 pb-2">
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Account Information</p>
                    </div>
                    <div className="divide-y divide-gray-50">
                        {/* Email */}
                        <div className="flex items-center gap-4 px-5 py-4">
                            <div className="w-9 h-9 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0">
                                <Mail size={16} className="text-gray-500" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Email Address</p>
                                <p className="text-sm font-bold text-gray-800 truncate">{user?.email || "No email"}</p>
                            </div>
                        </div>

                        {/* Phone */}
                        <div className="flex items-center gap-4 px-5 py-4">
                            <div className="w-9 h-9 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0">
                                <Smartphone size={16} className="text-gray-500" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Phone Number</p>
                                <p className="text-sm font-bold text-gray-800">{user?.phone || "Not provided"}</p>
                            </div>
                        </div>

                        {/* Location */}
                        <div className="flex items-center gap-4 px-5 py-4">
                            <div className="w-9 h-9 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0">
                                <MapPin size={16} className="text-gray-500" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Location / Area</p>
                                <p className="text-sm font-bold text-gray-800">
                                    {[user?.ward, user?.lga, user?.state].filter(Boolean).join(", ") || "No location set"}
                                </p>
                            </div>
                        </div>

                        {/* Feeder */}
                        {(user?.assignedFeeders?.length > 0 || user?.feeder) && (() => {
                            const feederName = user?.assignedFeeders?.[0]?.name || user?.feeder;
                            const matchedFeeder = locations.feeders?.find(f => f.name?.toLowerCase().trim() === feederName?.toLowerCase().trim());
                            const bandInfo = matchedFeeder?.band ? ` • Band ${matchedFeeder.band}` : "";
                            return (
                                <div className="flex items-center gap-4 px-5 py-4">
                                    <div className="w-9 h-9 rounded-xl bg-blue-50 flex items-center justify-center flex-shrink-0">
                                        <Zap size={16} className="text-blue-600" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <p className="text-[10px] font-black text-blue-500 uppercase tracking-widest">Assigned Feeder</p>
                                        <p className="text-sm font-bold text-blue-800">{feederName}{bandInfo}</p>
                                    </div>
                                </div>
                            );
                        })()}
                    </div>
                </div>

                {/* ── Referral Section (preserved) ── */}
                {referralInfo?.referralCode && (
                    <div className="bg-white rounded-3xl shadow-sm border border-gray-100 overflow-hidden">
                        <div className="p-5">
                            <div className="flex items-center gap-3 mb-4">
                                <div className="w-9 h-9 bg-blue-50 rounded-xl flex items-center justify-center">
                                    <Users size={18} className="text-blue-600" />
                                </div>
                                <div>
                                    <h3 className="font-black text-gray-900 text-sm">Invite Friends</h3>
                                    <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest">Share &amp; Grow</p>
                                </div>
                            </div>

                            <div className="bg-gray-50 rounded-2xl p-4 mb-4">
                                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Your Referral Link</p>
                                <p className="text-sm font-mono font-bold text-gray-700 break-all">
                                    {window.location.origin}{referralInfo?.referralPath}
                                </p>
                            </div>

                            <div className="flex gap-3 mb-4">
                                <button
                                    onClick={handleCopyReferralLink}
                                    className="flex-1 py-3 primary-btn text-white rounded-2xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-black active:scale-[0.98] cursor-pointer"
                                >
                                    {copySuccess ? (<><CheckCircle2 size={14} /> Copied!</>) : (<><Copy size={14} /> Copy Link</>)}
                                </button>
                                <button
                                    onClick={handleShareReferralLink}
                                    className="flex-1 py-3 primary-btn text-white rounded-2xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-black active:scale-[0.98] cursor-pointer"
                                >
                                    <Share2 size={14} /> Share
                                </button>
                            </div>
                            {copyError && (
                                <p className="text-xs font-bold text-red-600 mb-3 text-center">{copyError}</p>
                            )}

                            {referralInfo.stats && (
                                <div className="grid grid-cols-3 gap-3">
                                    <div className="bg-gray-50 rounded-xl p-3 text-center">
                                        <MousePointerClick size={15} className="text-gray-400 mx-auto mb-1" />
                                        <p className="text-lg font-black text-gray-900">{referralInfo.stats.clicks || 0}</p>
                                        <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Clicks</p>
                                    </div>
                                    <div className="bg-gray-50 rounded-xl p-3 text-center">
                                        <UserPlus size={15} className="text-blue-400 mx-auto mb-1" />
                                        <p className="text-lg font-black text-gray-900">{referralInfo.stats.signups || 0}</p>
                                        <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Signups</p>
                                    </div>
                                    <div className="bg-gray-50 rounded-xl p-3 text-center">
                                        <UserCheck size={15} className="text-green-400 mx-auto mb-1" />
                                        <p className="text-lg font-black text-gray-900">{referralInfo.stats.activations || 0}</p>
                                        <p className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">Activated</p>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* ── SECTION 3: Settings & Information Card ── */}
                <div className="bg-white rounded-3xl border border-gray-100 shadow-sm overflow-hidden">
                    <div className="px-5 pt-5 pb-2">
                        <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Settings &amp; Information</p>
                    </div>
                    <div className="divide-y divide-gray-50">
                        <button
                            className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 active:bg-gray-100 transition-colors group"
                            onClick={() => navigate("/notification-settings")}
                        >
                            <div className="w-9 h-9 rounded-xl bg-blue-50 flex items-center justify-center flex-shrink-0 group-active:scale-95 transition-transform">
                                <Bell size={16} className="text-blue-600" />
                            </div>
                            <div className="text-left flex-1 min-w-0">
                                <p className="text-sm font-bold text-gray-800">Notifications</p>
                                <p className="text-xs text-gray-400 font-medium">Outage alerts &amp; report updates</p>
                            </div>
                            <ChevronRight size={16} className="text-gray-300 group-hover:text-blue-500 transition-colors flex-shrink-0" />
                        </button>

                        <button
                            className="w-full flex items-center gap-4 px-5 py-4 hover:bg-gray-50 active:bg-gray-100 transition-colors group"
                            onClick={() => navigate("/about-us")}
                        >
                            <div className="w-9 h-9 rounded-xl bg-blue-50 flex items-center justify-center flex-shrink-0 group-active:scale-95 transition-transform">
                                <HelpCircle size={16} className="text-blue-600" />
                            </div>
                            <div className="text-left flex-1 min-w-0">
                                <p className="text-sm font-bold text-gray-800">About Nikola</p>
                                <p className="text-xs text-gray-400 font-medium">Information, Terms &amp; Conditions</p>
                            </div>
                            <ChevronRight size={16} className="text-gray-300 group-hover:text-blue-500 transition-colors flex-shrink-0" />
                        </button>
                    </div>
                </div>

                {user?.role === "user" && <button onClick={() => navigate("/delete-account")} className="w-full text-red-700 bg-white border border-red-200 rounded-xl p-3 font-semibold">Request account deletion</button>}
                {/* ── SECTION 4: Logout ── */}
                <button
                    onClick={handleLogout}
                    className="w-full flex items-center justify-center gap-3 p-5 rounded-3xl bg-red-50 text-red-600 font-black text-sm uppercase tracking-widest hover:bg-red-100 active:scale-[0.98] transition-all border border-red-100"
                >
                    <LogOut size={18} />
                    Sign Out Account
                </button>

                {/* ── SECTION 5: Version Footer ── */}
                <div className="text-center pb-2">
                    <p className="text-[10px] font-black text-gray-300 uppercase tracking-widest">Nikola v1.0.4 (Beta)</p>
                </div>

            </main>

            {/* Edit Profile Modal */}
            {isEditing && (
                <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-300">
                    <div
                        className="absolute inset-0 bg-gray-900/60 backdrop-blur-sm"
                        onClick={() => setIsEditing(false)}
                    />
                    <div className="bg-white w-full sm:max-w-md rounded-t-[2.5rem] sm:rounded-[2.5rem] p-6 sm:p-8 relative z-10 shadow-2xl animate-in slide-in-from-bottom-full sm:zoom-in-95 duration-300 max-h-[90vh] overflow-y-auto custom-scrollbar">
                        <button
                            onClick={() => setIsEditing(false)}
                            className="absolute right-6 top-6 p-2 bg-black text-white hover:bg-gray-900 rounded-full transition-colors z-20"
                        >
                            <X size={20} />
                        </button>

                        <div className="sticky top-0 bg-white pb-4 mb-2 z-10">
                            <h2 className="text-2xl font-black text-gray-900 flex items-center gap-3">
                                <span className="w-2 h-8 bg-blue-600 rounded-full"></span>
                                Edit Profile
                            </h2>
                        </div>

                        {message.text && (
                            <div className={`mb-6 p-4 rounded-xl flex items-center gap-3 shadow-sm ${message.type === 'success' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                                {message.type === 'success' ? <CheckCircle2 size={24} /> : <HelpCircle size={24} />}
                                <p className="font-bold text-sm">{message.text}</p>
                            </div>
                        )}

                        <form onSubmit={handleSaveProfile} className="space-y-4">
                            <div className="space-y-4">
                                <div>
                                    <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">Full Name</label>
                                    <input
                                        type="text"
                                        name="fullName"
                                        value={formData.fullName}
                                        onChange={handleChange}
                                        className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                                        required
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">Email Address</label>
                                    <input
                                        type="email"
                                        name="email"
                                        value={formData.email}
                                        onChange={handleChange}
                                        className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                                        required
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">Phone Number</label>
                                    <input
                                        type="tel"
                                        name="phone"
                                        value={formData.phone}
                                        onChange={handleChange}
                                        placeholder="e.g., 08012345678"
                                        maxLength="11"
                                        className={`w-full p-4 bg-gray-50 border rounded-2xl focus:ring-2 outline-none transition-all font-medium ${phoneError && formData.phone ? "border-red-300 focus:ring-red-500" : "border-gray-100 focus:ring-blue-500"}`}
                                    />
                                    {phoneError && formData.phone && (
                                        <p className="text-xs text-red-500 font-bold mt-1 ml-1">{phoneError}</p>
                                    )}
                                    {formData.phone && formData.phone.length === 11 && !phoneError && (
                                        <p className="text-xs text-green-500 font-bold mt-1 ml-1">✓ Valid phone number</p>
                                    )}
                                </div>

                                {(formData.password || formData.email !== user?.email) && (
                                  <div>
                                    <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">Current Password (required to change login credentials)</label>
                                    <input type="password" name="currentPassword" autoComplete="current-password"
                                      value={formData.currentPassword} onChange={handleChange} required
                                      className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl" />
                                  </div>
                                )}
                                <div>
                                    <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">New Password (optional)</label>
                                    <input
                                        type="password"
                                        name="password"
                                        value={formData.password}
                                        onChange={handleChange}
                                        placeholder="Leave blank to keep unchanged"
                                        className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                                    />
                                </div>



                                <div>
                                    <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">Notification Preference</label>
                                    <select
                                        name="notificationPreference"
                                        value={formData.notificationPreference === "phone" ? "in-app" : (formData.notificationPreference === "sms" ? "push" : formData.notificationPreference)}
                                        onChange={handleChange}
                                        className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium"
                                    >
                                        <option value="in-app">In-App Notification</option>
                                        <option value="push">Push Notification (FCM)</option>
                                        <option value="email">Email</option>
                                        <option value="off">Off (Disable Notifications)</option>
                                    </select>
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">
                                        State {user?.company?.coverageStates?.length ? `(${user?.company?.name || "Company"} Authorized Coverage)` : ""}
                                    </label>
                                    <select
                                        name="state"
                                        value={formData.state}
                                        onChange={(e) => {
                                            const newState = e.target.value;
                                            setFormData(prev => ({ ...prev, state: newState, lga: "", ward: "" }));
                                        }}
                                        disabled={isLocLoading}
                                        className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium text-sm"
                                        required
                                    >
                                        <option value="">Select State</option>
                                        {selectableStates.map(st => (
                                            <option key={st._id || st.name} value={st.name}>{st.name}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">LGA</label>
                                        <select
                                            name="lga"
                                            value={formData.lga}
                                            onChange={(e) => {
                                                const newLga = e.target.value;
                                                setFormData(prev => ({ ...prev, lga: newLga, ward: "" }));
                                            }}
                                            disabled={isLocLoading || !formData.state}
                                            className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium text-sm disabled:opacity-50"
                                            required
                                        >
                                            <option value="">Select LGA</option>
                                            {filteredLgas.map(lga => (
                                                <option key={lga._id} value={lga.name}>{lga.name}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-gray-600 mb-1 ml-1">Area / Ward</label>
                                        <select
                                            name="ward"
                                            value={formData.ward}
                                            onChange={(e) => {
                                                const newWard = e.target.value;
                                                setFormData(prev => ({ ...prev, ward: newWard }));
                                            }}
                                            disabled={isLocLoading || !formData.lga}
                                            className="w-full p-4 bg-gray-50 border border-gray-100 rounded-2xl focus:ring-2 focus:ring-blue-500 outline-none transition-all font-medium text-sm disabled:opacity-50"
                                            required
                                        >
                                            <option value="">Select Area</option>
                                            {filteredWards.map(area => (
                                                <option key={area._id} value={area.name}>{area.name}</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            </div>

                            <div className="sticky bottom-0 bg-white pt-4 mt-6 z-10">
                                <button
                                    type="submit"
                                    disabled={isLoading || (formData.phone && normalizePhoneInput(formData.phone).length !== 11)}
                                    className="w-full bg-blue-600 text-white py-4 rounded-2xl font-black text-sm uppercase tracking-widest shadow-xl shadow-blue-200 hover:bg-blue-700 transition-all flex items-center justify-center gap-2 disabled:opacity-75 disabled:cursor-not-allowed submit-btn"
                                >
                                    {isLoading ? (
                                        <><Loader2 className="animate-spin" size={20} /> Saving...</>
                                    ) : (
                                        <>
                                            <CheckCircle2 size={20} />
                                            Save Changes
                                        </>
                                    )}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Logout Confirmation Modal */}
            {showLogoutConfirm && (
                <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-300">
                    <div
                        className="absolute inset-0 bg-gray-900/60 backdrop-blur-sm"
                        onClick={() => setShowLogoutConfirm(false)}
                    />
                    <div className="bg-white w-full sm:max-w-sm rounded-t-[2.5rem] sm:rounded-[2.5rem] p-6 sm:p-8 relative z-10 shadow-2xl animate-in slide-in-from-bottom-full sm:zoom-in-95 duration-300">
                        <div className="text-center mb-6">
                            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
                                <LogOut size={32} className="text-red-600" />
                            </div>
                            <h2 className="text-2xl font-black text-gray-900 mb-2">Sign Out?</h2>
                            <p className="text-gray-600 font-medium">Are you sure you want to sign out? You'll need to log back in to access your account.</p>
                        </div>

                        <div className="space-y-3">
                            <button
                                onClick={confirmLogout}
                                className="w-full py-4 rounded-2xl font-black bg-red-600 text-black hover:bg-red-500 active:scale-[0.98] transition-all shadow-lg shadow-red-200"
                            >
                                Yes, Sign Me Out
                            </button>
                            <button
                                onClick={() => setShowLogoutConfirm(false)}
                                className="w-full py-4 rounded-2xl font-black primary-btn active:scale-[0.98] transition-all shadow-lg shadow-gray-200"
                            >
                                No, Stay Logged In
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default Profile;

