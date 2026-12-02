import { useState, useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { 
    Eye, EyeOff, Loader2, User, Mail, Lock, ShieldCheck, 
    CheckCircle2, AlertCircle, MapPin, Globe, UserPlus 
} from "lucide-react";
import { register } from "../services/authService";
import locationService from "../services/locationService";
import api from "../services/api";
import nikolaLogo from "../assets/images/nikola.jpeg";

const Register = () => {
    const navigate = useNavigate();

    // Cascading location state
    const [countries, setCountries] = useState([]);
    const [states, setStates] = useState([]);
    const [lgas, setLgas] = useState([]);
    const [wards, setWards] = useState([]);
    const [detectedFeeder, setDetectedFeeder] = useState("Unknown Feeder");

    // Selected IDs for API cascading
    const [selectedCountryId, setSelectedCountryId] = useState("");
    const [selectedStateId, setSelectedStateId] = useState("");
    const [selectedLgaId, setSelectedLgaId] = useState("");
    const [selectedWardId, setSelectedWardId] = useState("");

    // Loading & error states
    const [isCountriesLoading, setIsCountriesLoading] = useState(true);
    const [isStatesLoading, setIsStatesLoading] = useState(false);
    const [isLgasLoading, setIsLgasLoading] = useState(false);
    const [isWardsLoading, setIsWardsLoading] = useState(false);
    const [isFeederLoading, setIsFeederLoading] = useState(false);
    const [locError, setLocError] = useState("");

    const [referralInfo, setReferralInfo] = useState(null);

    const [formData, setFormData] = useState({
        fullName: "",
        email: "",
        phone: "",
        country: "",
        state: "",
        lga: "",
        ward: "",
        password: "",
        confirmPassword: "",
    });

    const [showPassword, setShowPassword] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    // Step 1: Load active countries on mount
    useEffect(() => {
        let isMounted = true;
        const fetchCountries = async () => {
            try {
                setIsCountriesLoading(true);
                setLocError("");
                const res = await locationService.getActiveCountries();
                const list = Array.isArray(res) ? res : (res?.data || res?.countries || []);
                const activeList = list.filter((c) => c.isActive !== false && c.status !== "inactive");
                
                if (isMounted) {
                    setCountries(activeList);
                    // If only 1 active country exists in system, pre-select it automatically
                    if (activeList.length === 1) {
                        const defaultCountry = activeList[0];
                        setSelectedCountryId(defaultCountry._id);
                        setFormData((prev) => ({ ...prev, country: defaultCountry.name }));
                    }
                }
            } catch (err) {
                console.error("Failed to load active countries", err);
                if (isMounted) {
                    setLocError("Failed to load country list. Please refresh or try again.");
                }
            } finally {
                if (isMounted) setIsCountriesLoading(false);
            }
        };

        fetchCountries();
        return () => { isMounted = false; };
    }, []);

    // Step 2: Fetch states when selectedCountryId changes
    useEffect(() => {
        if (!selectedCountryId) {
            setStates([]);
            setSelectedStateId("");
            setFormData((prev) => ({ ...prev, state: "", lga: "", ward: "" }));
            setLgas([]);
            setSelectedLgaId("");
            setWards([]);
            setSelectedWardId("");
            setDetectedFeeder("Unknown Feeder");
            return;
        }

        let isMounted = true;
        const fetchStates = async () => {
            try {
                setIsStatesLoading(true);
                setLocError("");
                const res = await locationService.getActiveStates(selectedCountryId);
                const list = Array.isArray(res) ? res : (res?.data || res?.states || []);
                const activeStates = list.filter((s) => s.isActive !== false && s.status !== "inactive");
                if (isMounted) {
                    setStates(activeStates);
                }
            } catch (err) {
                console.error("Failed to load states for country", err);
                if (isMounted) {
                    setStates([]);
                    setLocError("Failed to load states for the selected country.");
                }
            } finally {
                if (isMounted) setIsStatesLoading(false);
            }
        };

        fetchStates();
        return () => { isMounted = false; };
    }, [selectedCountryId]);

    // Step 3: Fetch LGAs when selectedStateId changes
    useEffect(() => {
        if (!selectedStateId) {
            setLgas([]);
            setSelectedLgaId("");
            setFormData((prev) => ({ ...prev, lga: "", ward: "" }));
            setWards([]);
            setSelectedWardId("");
            setDetectedFeeder("Unknown Feeder");
            return;
        }

        let isMounted = true;
        const fetchLgas = async () => {
            try {
                setIsLgasLoading(true);
                setLocError("");
                const res = await locationService.getLGAs(selectedStateId);
                const list = Array.isArray(res) ? res : (res?.data || res?.lgas || []);
                const activeLgas = list.filter((l) => l.isActive !== false && l.status !== "inactive");
                if (isMounted) {
                    setLgas(activeLgas);
                }
            } catch (err) {
                console.error("Failed to load LGAs for state", err);
                if (isMounted) {
                    setLgas([]);
                    setLocError("Failed to load LGAs for the selected state.");
                }
            } finally {
                if (isMounted) setIsLgasLoading(false);
            }
        };

        fetchLgas();
        return () => { isMounted = false; };
    }, [selectedStateId]);

    // Step 4: Fetch Wards when selectedLgaId changes
    useEffect(() => {
        if (!selectedLgaId) {
            setWards([]);
            setSelectedWardId("");
            setFormData((prev) => ({ ...prev, ward: "" }));
            setDetectedFeeder("Unknown Feeder");
            return;
        }

        let isMounted = true;
        const fetchWards = async () => {
            try {
                setIsWardsLoading(true);
                setLocError("");
                const res = await locationService.getWards(selectedLgaId);
                const list = Array.isArray(res) ? res : (res?.data || res?.wards || []);
                const activeWards = list.filter((w) => w.isActive !== false);
                if (isMounted) {
                    setWards(activeWards);
                }
            } catch (err) {
                console.error("Failed to load areas for LGA", err);
                if (isMounted) {
                    setWards([]);
                    setLocError("Failed to load areas for the selected LGA.");
                }
            } finally {
                if (isMounted) setIsWardsLoading(false);
            }
        };

        fetchWards();
        return () => { isMounted = false; };
    }, [selectedLgaId]);

    // Step 5: Feeder auto-detection when selectedWardId changes
    useEffect(() => {
        if (!selectedWardId) {
            setDetectedFeeder("Unknown Feeder");
            return;
        }

        let isMounted = true;
        const fetchFeederForWard = async () => {
            try {
                setIsFeederLoading(true);
                const res = await locationService.getFeeders([selectedWardId]);
                const list = Array.isArray(res) ? res : (res?.feeders || res?.data || []);
                if (isMounted) {
                    const matchingFeeder = list.find((f) => 
                        f.wards?.some((w) => {
                            const wId = typeof w === 'string' ? w : w?._id;
                            return String(wId) === String(selectedWardId);
                        })
                    );
                    setDetectedFeeder(matchingFeeder ? matchingFeeder.name : "Unknown Feeder");
                }
            } catch (err) {
                console.error("Failed to detect feeder for ward", err);
                if (isMounted) {
                    setDetectedFeeder("Unknown Feeder");
                }
            } finally {
                if (isMounted) setIsFeederLoading(false);
            }
        };

        fetchFeederForWard();
        return () => { isMounted = false; };
    }, [selectedWardId]);

    // Resolve referral code from localStorage
    useEffect(() => {
        const storedCode = localStorage.getItem("nikola_referral_code");
        if (storedCode) {
            setReferralInfo({ code: storedCode });
            api.get(`referral/resolve/${encodeURIComponent(storedCode)}`)
                .then((res) => {
                    if (res.data?.valid) {
                        setReferralInfo({ code: storedCode, referrerName: res.data.referrerName });
                    }
                })
                .catch(() => {});
        }
    }, []);

    const normalizePhoneInput = (input) => {
        let digits = (input || "").toString().replace(/\D/g, "");
        if (!digits) return "";
        
        if (digits.startsWith("234")) {
            digits = "0" + digits.slice(3);
        }
        
        if (digits.length === 10 && !digits.startsWith("0")) {
            return "0" + digits;
        }
        
        return digits;
    };

    const handleChange = (e) => {
        const { name, value } = e.target;

        if (name === "phone") {
            const onlyNumbers = value.replace(/\D/g, "");
            const trimmed = onlyNumbers.slice(0, 11);
            setFormData((prev) => ({ ...prev, [name]: trimmed }));
        } else if (name === "country") {
            const countryId = value;
            const countryObj = countries.find((c) => c._id === countryId);
            setSelectedCountryId(countryId);
            setFormData((prev) => ({
                ...prev,
                country: countryObj ? countryObj.name : "",
                state: "",
                lga: "",
                ward: "",
            }));
            setSelectedStateId("");
            setSelectedLgaId("");
            setSelectedWardId("");
        } else if (name === "state") {
            const stateId = value;
            const stateObj = states.find((s) => s._id === stateId);
            setSelectedStateId(stateId);
            setFormData((prev) => ({
                ...prev,
                state: stateObj ? stateObj.name : "",
                lga: "",
                ward: "",
            }));
            setSelectedLgaId("");
            setSelectedWardId("");
        } else if (name === "lga") {
            const lgaId = value;
            const lgaObj = lgas.find((l) => l._id === lgaId);
            setSelectedLgaId(lgaId);
            setFormData((prev) => ({
                ...prev,
                lga: lgaObj ? lgaObj.name : "",
                ward: "",
            }));
            setSelectedWardId("");
        } else if (name === "ward") {
            const wardId = value;
            const wardObj = wards.find((w) => w._id === wardId);
            setSelectedWardId(wardId);
            setFormData((prev) => ({
                ...prev,
                ward: wardObj ? wardObj.name : "",
            }));
        } else {
            setFormData((prev) => ({ ...prev, [name]: value }));
        }

        if (error) setError("");
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError("");
        setSuccess("");

        // Client-side validations
        if (!formData.fullName.trim()) {
            setError("Full name is required.");
            return;
        }
        if (!formData.email.trim()) {
            setError("Email address is required.");
            return;
        }
        
        const phoneToSend = normalizePhoneInput(formData.phone);
        if (phoneToSend.length !== 11 || !phoneToSend.startsWith("0")) {
            setError("Please enter a valid 10 or 11-digit phone number (e.g., 08012345678 or 8012345678).");
            return;
        }

        if (!formData.country) {
            setError("Please select a country.");
            return;
        }
        if (!formData.state) {
            setError("Please select a valid active state.");
            return;
        }
        if (!formData.lga) {
            setError("Local Government Area is required.");
            return;
        }
        if (!formData.ward) {
            setError("Area/Ward is required.");
            return;
        }
        if (formData.password !== formData.confirmPassword) {
            setError("Passwords do not match.");
            return;
        }
        if (formData.password.length < 6) {
            setError("Password must be at least 6 characters.");
            return;
        }

        setIsLoading(true);

        try {
            await register({
                fullName: formData.fullName,
                email: formData.email,
                phone: phoneToSend,
                country: formData.country,
                state: formData.state,
                lga: formData.lga,
                ward: formData.ward,
                feeder: detectedFeeder || "Unknown Feeder",
                password: formData.password,
                referralCode: referralInfo?.code || undefined
            });

            localStorage.removeItem("nikola_referral_code");
            setSuccess("Account created successfully! Redirecting...");
            setTimeout(() => navigate("/"), 1500);
        } catch (err) {
            const msg = err.response?.data?.message || "Registration failed. Please try again.";
            setError(msg);
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="flex items-center justify-center min-h-[calc(100vh-72px)] bg-gradient-to-br from-blue-50 to-indigo-100 p-4">
            <form
                onSubmit={handleSubmit}
                className="bg-white p-8 rounded-2xl shadow-xl w-full max-w-md border border-gray-100 max-h-[90vh] overflow-y-auto"
            >
                <div className="text-center mb-6">
                    <h2 className="text-3xl font-bold text-gray-800 mb-2 flex items-center justify-center gap-2">
                        Join Nikola <img src={nikolaLogo} alt="Nikola Logo" className="w-8 h-8 object-contain rounded-xl" />
                    </h2>
                    <p className="text-gray-500 text-sm">Create an account to start reporting issues</p>
                </div>

                {referralInfo?.referrerName && (
                    <div className="mb-6 flex items-center gap-2 px-4 py-3 bg-green-50 border border-green-100 rounded-2xl">
                        <UserPlus size={16} className="text-green-600 shrink-0" />
                        <span className="text-xs font-bold text-green-700">
                            Invited by {referralInfo.referrerName}
                        </span>
                    </div>
                )}

                {/* Location Error Banner */}
                {locError && (
                    <div className="mb-4 p-3 bg-amber-50 text-amber-700 rounded-xl text-sm font-medium border border-amber-100 flex items-center gap-2">
                        <AlertCircle size={16} className="shrink-0" />
                        {locError}
                    </div>
                )}

                {/* Error Banner */}
                {error && (
                    <div className="mb-4 p-3 bg-red-50 text-red-600 rounded-xl text-sm font-medium border border-red-100 flex items-center gap-2">
                        <AlertCircle size={16} className="shrink-0" />
                        {error}
                    </div>
                )}

                {/* Success Banner */}
                {success && (
                    <div className="mb-4 p-3 bg-green-50 text-green-600 rounded-xl text-sm font-medium border border-green-100 flex items-center gap-2">
                        <CheckCircle2 size={16} className="shrink-0" />
                        {success}
                    </div>
                )}

                <div className="space-y-4">
                    {/* Full Name */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Full Name</label>
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                <User size={18} />
                            </span>
                            <input
                                type="text"
                                name="fullName"
                                required
                                placeholder="John Doe"
                                className="w-full pl-10 pr-3 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                                value={formData.fullName}
                                onChange={handleChange}
                            />
                        </div>
                    </div>

                    {/* Email */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Email Address</label>
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                <Mail size={18} />
                            </span>
                            <input
                                type="email"
                                name="email"
                                required
                                placeholder="name@example.com"
                                className="w-full pl-10 pr-3 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                                value={formData.email}
                                onChange={handleChange}
                            />
                        </div>
                    </div>

                    {/* Phone Number */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Phone Number</label>
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-lg">🇳🇬</span>
                            <span className="absolute left-10 top-1/2 -translate-y-1/2 text-gray-500 font-semibold">+234</span>
                            <input
                                type="tel"
                                name="phone"
                                required
                                placeholder="8012345678"
                                maxLength="11"
                                className="w-full pl-24 pr-3 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                                value={formData.phone}
                                onChange={handleChange}
                            />
                            {formData.phone && (
                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-gray-500">
                                    {formData.phone.length}/11
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Dependent Dropdown 1: Country */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center justify-between">
                            <span>Country</span>
                            {isCountriesLoading && (
                                <span className="text-xs text-blue-600 flex items-center gap-1 font-normal">
                                    <Loader2 size={12} className="animate-spin" /> Loading countries...
                                </span>
                            )}
                        </label>
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                <Globe size={18} />
                            </span>
                            <select
                                name="country"
                                required
                                value={selectedCountryId}
                                onChange={handleChange}
                                disabled={isCountriesLoading || countries.length === 0}
                                className="w-full pl-10 pr-8 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all disabled:bg-gray-50 disabled:text-gray-400 appearance-none"
                            >
                                <option value="">
                                    {isCountriesLoading
                                        ? "Loading countries..."
                                        : countries.length === 0
                                        ? "No countries available"
                                        : "Select your country"}
                                </option>
                                {countries.map((c) => (
                                    <option key={c._id} value={c._id}>
                                        {c.name}
                                    </option>
                                ))}
                            </select>
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none text-xs">▼</span>
                        </div>
                    </div>

                    {/* Dependent Dropdown 2: State (filtered by Country) */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center justify-between">
                            <span>State</span>
                            {isStatesLoading && (
                                <span className="text-xs text-blue-600 flex items-center gap-1 font-normal">
                                    <Loader2 size={12} className="animate-spin" /> Loading states...
                                </span>
                            )}
                        </label>
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                <MapPin size={18} />
                            </span>
                            <select
                                name="state"
                                required
                                value={selectedStateId}
                                onChange={handleChange}
                                disabled={!selectedCountryId || isStatesLoading || states.length === 0}
                                className="w-full pl-10 pr-8 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all disabled:bg-gray-50 disabled:text-gray-400 appearance-none"
                            >
                                <option value="">
                                    {!selectedCountryId
                                        ? "Select country first"
                                        : isStatesLoading
                                        ? "Loading states..."
                                        : states.length === 0
                                        ? "No states found for selected country"
                                        : "Select your state"}
                                </option>
                                {states.map((s) => (
                                    <option key={s._id} value={s._id}>
                                        {s.name}
                                    </option>
                                ))}
                            </select>
                            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none text-xs">▼</span>
                        </div>
                    </div>

                    {/* Dependent Dropdown 3: LGA (filtered by State) & Area (filtered by LGA) */}
                    <div className="grid grid-cols-2 gap-4">
                        {/* LGA Selection */}
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center justify-between">
                                <span>Local Govt (LGA)</span>
                                {isLgasLoading && <Loader2 size={12} className="animate-spin text-blue-600" />}
                            </label>
                            <div className="relative">
                                <select
                                    name="lga"
                                    required
                                    value={selectedLgaId}
                                    onChange={handleChange}
                                    disabled={!selectedStateId || isLgasLoading || lgas.length === 0}
                                    className="w-full px-3 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all appearance-none pr-8 disabled:bg-gray-50 disabled:text-gray-400 text-sm"
                                >
                                    <option value="">
                                        {!selectedStateId
                                            ? "Select state first"
                                            : isLgasLoading
                                            ? "Loading LGAs..."
                                            : lgas.length === 0
                                            ? "No LGAs available for this state"
                                            : "Select LGA"}
                                    </option>
                                    {lgas
                                        .slice()
                                        .sort((a, b) => a.name.localeCompare(b.name))
                                        .map((lga) => (
                                            <option key={lga._id} value={lga._id}>
                                                {lga.name}
                                            </option>
                                        ))}
                                </select>
                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none text-xs">▼</span>
                            </div>
                        </div>

                        {/* Area/Ward Selection */}
                        <div>
                            <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center justify-between">
                                <span>Area</span>
                                {isWardsLoading && <Loader2 size={12} className="animate-spin text-blue-600" />}
                            </label>
                            <div className="relative">
                                <select
                                    name="ward"
                                    required
                                    value={selectedWardId}
                                    onChange={handleChange}
                                    disabled={!selectedLgaId || isWardsLoading || wards.length === 0}
                                    className="w-full px-3 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all appearance-none pr-8 disabled:bg-gray-50 disabled:text-gray-400 text-sm"
                                >
                                    <option value="">
                                        {!selectedLgaId
                                            ? "Select LGA first"
                                            : isWardsLoading
                                            ? "Loading areas..."
                                            : wards.length === 0
                                            ? "No areas available for this LGA"
                                            : "Select Area"}
                                    </option>
                                    {wards
                                        .slice()
                                        .sort((a, b) => a.name.localeCompare(b.name))
                                        .map((area) => (
                                            <option key={area._id} value={area._id}>
                                                {area.name}
                                            </option>
                                        ))}
                                </select>
                                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none text-xs">▼</span>
                            </div>
                        </div>
                    </div>

                    {/* Auto-detected Feeder display */}
                    {formData.ward && (
                        <div className="text-[11px] text-blue-600 font-bold mt-1 ml-1 flex items-center gap-1.5 bg-blue-50/70 p-2.5 rounded-xl border border-blue-100">
                            <img 
                                src="/logo.png" 
                                alt="Logo" 
                                className="w-3.5 h-3.5 object-contain" 
                                onError={(e) => { e.currentTarget.style.display = 'none'; }} 
                            />
                            <span>Auto-detected Feeder:</span>
                            {isFeederLoading ? (
                                <span className="text-gray-500 font-normal flex items-center gap-1">
                                    <Loader2 size={10} className="animate-spin" /> Detecting...
                                </span>
                            ) : (
                                <span className="text-blue-800 font-semibold">{detectedFeeder}</span>
                            )}
                        </div>
                    )}

                    {/* Password */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Password</label>
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                <Lock size={18} />
                            </span>
                            <input
                                type={showPassword ? "text" : "password"}
                                name="password"
                                required
                                placeholder="Min. 6 characters"
                                className="w-full pl-10 pr-10 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                                value={formData.password}
                                onChange={handleChange}
                            />
                            <button
                                type="button"
                                onClick={() => setShowPassword(!showPassword)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                            >
                                {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                            </button>
                        </div>
                    </div>

                    {/* Confirm Password */}
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">Confirm Password</label>
                        <div className="relative">
                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">
                                <ShieldCheck size={18} />
                            </span>
                            <input
                                type={showPassword ? "text" : "password"}
                                name="confirmPassword"
                                required
                                placeholder="Re-enter your password"
                                className="w-full pl-10 pr-10 py-3 border border-gray-200 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none transition-all"
                                value={formData.confirmPassword}
                                onChange={handleChange}
                            />
                        </div>
                    </div>
                </div>

                <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full bg-black text-white p-4 rounded-xl font-semibold mt-6 hover:bg-gray-900 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed shadow-lg shadow-gray-400 submit-btn"
                >
                    {isLoading ? (
                        <>
                            <Loader2 className="animate-spin" size={20} />
                            Creating Account...
                        </>
                    ) : (
                        "Create Account"
                    )}
                </button>

                <p className="text-center text-gray-600 mt-6 text-sm">
                    Already have an account?{" "}
                    <Link to="/login" className="text-blue-600 font-semibold hover:underline">
                        Sign In
                    </Link>
                </p>
            </form>
        </div>
    );
};

export default Register;
