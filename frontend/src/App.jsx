import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D from "react-force-graph-2d";
import {
  analyzeRules,
  changePassword,
  fetchGoogleAuthConfig,
  loginWithGoogle,
  loginWithPassword,
  logoutAllSessions,
  logoutSessionToken,
  refreshSessionToken,
} from "./api";

const GOOGLE_CLIENT_ID_FROM_ENV = (import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim();

const formatNumber = (value) => new Intl.NumberFormat().format(value || 0);
const formatMetric = (value, digits = 4) => Number(value || 0).toFixed(digits);
const getNodeId = (nodeLike) => (typeof nodeLike === "object" ? nodeLike?.id : nodeLike);

const ROLE_OPTIONS = [
  {
    id: "admin",
    label: "Admin",
    description: "ดูภาพรวมระบบ อนุมัติการใช้งาน และกำกับสิทธิ์",
  },
  {
    id: "analyst",
    label: "Analyst",
    description: "วิเคราะห์เชิงลึก ปรับพารามิเตอร์ และตรวจคุณภาพกฎ",
  },
  {
    id: "business",
    label: "Business User",
    description: "โฟกัสกฎที่นำไปทำโปรโมชันและจัดวางสินค้าได้ทันที",
  },
];

const ROLE_DEFAULT_PARAMS = {
  admin: { minSupport: 0.01, minConfidence: 0.2, minLift: 1 },
  analyst: { minSupport: 0.01, minConfidence: 0.2, minLift: 1 },
  business: { minSupport: 0.015, minConfidence: 0.3, minLift: 1.2 },
};

const ROLE_DEFAULT_LOGIN = {
  admin: { username: "admin", password: "admin123" },
  analyst: { username: "analyst", password: "analyst123" },
  business: { username: "business", password: "business123" },
};

const ALGORITHM_OPTIONS = [
  { id: "apriori", label: "Apriori" },
  { id: "fpgrowth", label: "FP-Growth" },
];

const PARAMETER_PRESETS = [
  {
    id: "balanced",
    label: "Balanced",
    description: "สมดุลระหว่างความครอบคลุมและความแม่นยำ",
    minSupport: 0.01,
    minConfidence: 0.2,
    minLift: 1.0,
  },
  {
    id: "exploration",
    label: "Exploration",
    description: "ค้นหาโอกาสใหม่ให้มากที่สุด",
    minSupport: 0.005,
    minConfidence: 0.12,
    minLift: 0.95,
  },
  {
    id: "precision",
    label: "High Precision",
    description: "เน้นกฎที่มั่นใจสูง ใช้งานเชิงกลยุทธ์",
    minSupport: 0.02,
    minConfidence: 0.35,
    minLift: 1.4,
  },
];

const interpolateColor = (ratio) => {
  const clamped = Math.max(0, Math.min(1, ratio));
  const from = [56, 189, 248];
  const to = [251, 146, 60];
  const r = Math.round(from[0] + (to[0] - from[0]) * clamped);
  const g = Math.round(from[1] + (to[1] - from[1]) * clamped);
  const b = Math.round(from[2] + (to[2] - from[2]) * clamped);
  return `rgb(${r}, ${g}, ${b})`;
};

const createCsvText = (rows, columns) => {
  const escaped = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  const header = columns.map((col) => escaped(col.label)).join(",");
  const body = rows.map((row) => columns.map((col) => escaped(row[col.key])).join(",")).join("\n");
  return `${header}\n${body}`;
};

const downloadBlob = (content, fileName, type) => {
  const blob = new Blob([content], { type });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
};

const formatTimestamp = (value) => {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
};

const CLUSTER_DEFINITIONS = [
  {
    key: "fresh",
    label: "Fresh",
    color: "#22c55e",
    keywords: ["organic", "avocado", "apple", "banana", "berries", "grape", "zucchini", "cucumber", "spinach", "lettuce", "onion", "tomato", "lemon", "lime", "fresh", "fruit", "vegetable"],
  },
  {
    key: "dairy",
    label: "Dairy",
    color: "#38bdf8",
    keywords: ["milk", "yogurt", "cheese", "butter", "cream", "egg", "kefir"],
  },
  {
    key: "snacks",
    label: "Snacks",
    color: "#f59e0b",
    keywords: ["chips", "cookie", "cracker", "chocolate", "snack", "bar", "popcorn", "candy", "nuts"],
  },
  {
    key: "beverage",
    label: "Beverage",
    color: "#a855f7",
    keywords: ["juice", "water", "soda", "coffee", "tea", "drink"],
  },
  {
    key: "protein",
    label: "Protein",
    color: "#ef4444",
    keywords: ["chicken", "beef", "pork", "turkey", "salmon", "tuna", "fish", "shrimp", "sausage", "meat"],
  },
  {
    key: "pantry",
    label: "Pantry",
    color: "#f97316",
    keywords: ["rice", "pasta", "sauce", "soup", "oil", "bread", "flour", "cereal", "salt", "pepper", "vinegar", "honey"],
  },
  {
    key: "household",
    label: "Household",
    color: "#64748b",
    keywords: ["detergent", "soap", "paper", "clean", "trash", "bag", "tissue"],
  },
];

const CLUSTER_META_BY_KEY = Object.fromEntries(
  CLUSTER_DEFINITIONS.map((item) => [item.key, item])
);

const classifyNodeCluster = (labelValue) => {
  const text = String(labelValue || "").toLowerCase();
  for (const cluster of CLUSTER_DEFINITIONS) {
    if (cluster.keywords.some((keyword) => text.includes(keyword))) {
      return cluster;
    }
  }
  return {
    key: "others",
    label: "Others",
    color: "#94a3b8",
  };
};

const hexToRgba = (hex, alpha) => {
  const normalized = String(hex || "").replace("#", "").trim();
  const safe = normalized.length === 3
    ? normalized.split("").map((ch) => `${ch}${ch}`).join("")
    : normalized.padEnd(6, "0").slice(0, 6);
  const r = parseInt(safe.slice(0, 2), 16);
  const g = parseInt(safe.slice(2, 4), 16);
  const b = parseInt(safe.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

function App() {
  const graphRef = useRef(null);
  const graphContainerRef = useRef(null);
  const googleButtonRef = useRef(null);
  const roleInitRef = useRef(false);
  const [role, setRole] = useState("analyst");
  const roleRef = useRef(role);
  const [file, setFile] = useState(null);
  const [algorithm, setAlgorithm] = useState("apriori");
  const [loginUsername, setLoginUsername] = useState(ROLE_DEFAULT_LOGIN.analyst.username);
  const [loginPassword, setLoginPassword] = useState(ROLE_DEFAULT_LOGIN.analyst.password);
  const [authToken, setAuthToken] = useState("");
  const [authUser, setAuthUser] = useState(null);
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [currentPasswordInput, setCurrentPasswordInput] = useState("");
  const [newPasswordInput, setNewPasswordInput] = useState("");
  const [confirmPasswordInput, setConfirmPasswordInput] = useState("");
  const [passwordOpLoading, setPasswordOpLoading] = useState(false);
  const [passwordOpMessage, setPasswordOpMessage] = useState("");
  const [authError, setAuthError] = useState("");
  const [googleAuthLoading, setGoogleAuthLoading] = useState(false);
  const [googleInitError, setGoogleInitError] = useState("");
  const [googleReady, setGoogleReady] = useState(false);
  const [googleClientId, setGoogleClientId] = useState(GOOGLE_CLIENT_ID_FROM_ENV);
  const [googleConfigLoading, setGoogleConfigLoading] = useState(!GOOGLE_CLIENT_ID_FROM_ENV);
  const [isGoogleSession, setIsGoogleSession] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState("balanced");
  const [activeView, setActiveView] = useState("overview");
  const [lastAnalyzedAt, setLastAnalyzedAt] = useState("");
  const [minSupport, setMinSupport] = useState(0.01);
  const [minConfidence, setMinConfidence] = useState(0.2);
  const [minLift, setMinLift] = useState(1.0);
  const [searchText, setSearchText] = useState("");
  const [filterSupport, setFilterSupport] = useState(0);
  const [filterConfidence, setFilterConfidence] = useState(0);
  const [filterLift, setFilterLift] = useState(0);
  const [filterPriority, setFilterPriority] = useState("all");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [graphCanvasWidth, setGraphCanvasWidth] = useState(840);
  const [graphFocusNodeId, setGraphFocusNodeId] = useState("");
  const [graphFocusClusterKey, setGraphFocusClusterKey] = useState("");
  const [graphHoveredNodeId, setGraphHoveredNodeId] = useState("");
  const [graphLabelMode, setGraphLabelMode] = useState("smart");
  const [graphSpread, setGraphSpread] = useState(1.8);
  const [graphLayoutMode, setGraphLayoutMode] = useState("semantic");

  const isBusiness = role === "business";
  const isAdmin = role === "admin";
  const canTune = role !== "business";
  const canUseDeepViews = role !== "business";
  const isSessionReady = Boolean(authToken && authUser);
  const canRunAnalysis = isSessionReady && !mustChangePassword;
  const hasGoogleAuthConfig = Boolean(googleClientId);

  useEffect(() => {
    let active = true;

    if (GOOGLE_CLIENT_ID_FROM_ENV) {
      setGoogleConfigLoading(false);
      return () => {
        active = false;
      };
    }

    const loadGoogleConfig = async () => {
      try {
        const payload = await fetchGoogleAuthConfig();
        if (!active) {
          return;
        }

        const backendClientId = String(payload?.client_id || "").trim();
        if (payload?.enabled && backendClientId) {
          setGoogleClientId(backendClientId);
          setGoogleInitError("");
          return;
        }

        setGoogleClientId("");
      } catch {
        if (!active) {
          return;
        }
        setGoogleClientId("");
      } finally {
        if (active) {
          setGoogleConfigLoading(false);
        }
      }
    };

    loadGoogleConfig();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!graphContainerRef.current) {
      return;
    }

    const updateSize = () => {
      if (!graphContainerRef.current) {
        return;
      }
      const nextWidth = Math.max(320, Math.floor(graphContainerRef.current.clientWidth) - 2);
      setGraphCanvasWidth(nextWidth);
    };

    updateSize();
    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(updateSize);
    observer.observe(graphContainerRef.current);
    return () => observer.disconnect();
  }, [activeView, canUseDeepViews]);

  const clearSession = () => {
    setAuthToken("");
    setAuthUser(null);
    setMustChangePassword(false);
    setIsGoogleSession(false);
  };

  const applyPreset = (presetId) => {
    const preset = PARAMETER_PRESETS.find((item) => item.id === presetId);
    if (!preset) {
      return;
    }
    setMinSupport(preset.minSupport);
    setMinConfidence(preset.minConfidence);
    setMinLift(preset.minLift);
    setSelectedPreset(preset.id);
  };

  const persistSession = ({ accessToken, user, authProvider }) => {
    setAuthToken(accessToken || "");
    setAuthUser(user || null);
    setMustChangePassword(Boolean(user?.must_change_password));
    if (authProvider === "google") {
      setIsGoogleSession(true);
    } else if (authProvider === "password") {
      setIsGoogleSession(false);
    }
  };

  const revokeGoogleIdentitySession = useCallback(async () => {
    if (!isGoogleSession) {
      return;
    }

    try {
      window.google?.accounts?.id?.disableAutoSelect?.();
    } catch {
      // Ignore SDK availability issues and continue with local session cleanup.
    }

    const email = String(authUser?.username || "").trim();
    if (email && typeof window.google?.accounts?.id?.revoke === "function") {
      await new Promise((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) {
            return;
          }
          settled = true;
          resolve();
        };
        const timer = window.setTimeout(done, 1600);
        window.google.accounts.id.revoke(email, () => {
          window.clearTimeout(timer);
          done();
        });
      });
    }

    setIsGoogleSession(false);
  }, [authUser?.username, isGoogleSession]);

  useEffect(() => {
    roleRef.current = role;
  }, [role]);

  const handleGoogleCredential = useCallback(
    async (credential) => {
      if (!credential) {
        setAuthError("Google login failed: missing credential");
        return;
      }

      setGoogleAuthLoading(true);
      setAuthError("");
      setPasswordOpMessage("");
      try {
        const payload = await loginWithGoogle({ idToken: credential, preferredRole: roleRef.current });
        persistSession({
          accessToken: payload.access_token,
          user: payload.user,
          authProvider: "google",
        });
      } catch (err) {
        const message = err?.response?.data?.detail || err.message || "Google login failed";
        setAuthError(String(message));
        clearSession();
      } finally {
        setGoogleAuthLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    if (!hasGoogleAuthConfig || isSessionReady) {
      return;
    }
    if (!googleButtonRef.current) {
      return;
    }

    const renderGoogleButton = () => {
      if (!window.google?.accounts?.id || !googleButtonRef.current) {
        return;
      }

      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async (response) => {
          await handleGoogleCredential(response?.credential);
        },
      });

      googleButtonRef.current.innerHTML = "";
      window.google.accounts.id.renderButton(googleButtonRef.current, {
        theme: "outline",
        size: "large",
        shape: "pill",
        text: "continue_with",
        width: 320,
      });

      setGoogleReady(true);
      setGoogleInitError("");
    };

    if (window.google?.accounts?.id) {
      renderGoogleButton();
      return;
    }

    const scriptId = "google-identity-client";
    let script = document.getElementById(scriptId);
    if (!script) {
      script = document.createElement("script");
      script.id = scriptId;
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    const onLoad = () => renderGoogleButton();
    const onError = () => {
      setGoogleInitError("ไม่สามารถโหลด Google Sign-In ได้ในขณะนี้");
      setGoogleReady(false);
    };

    script.addEventListener("load", onLoad);
    script.addEventListener("error", onError);

    return () => {
      script?.removeEventListener("load", onLoad);
      script?.removeEventListener("error", onError);
    };
  }, [googleClientId, handleGoogleCredential, hasGoogleAuthConfig, isSessionReady]);

  const tryRefreshSession = async () => {
    setRefreshing(true);
    try {
      const payload = await refreshSessionToken();
      persistSession({
        accessToken: payload.access_token,
        user: payload.user,
        authProvider: "password",
      });
      return payload;
    } catch {
      clearSession();
      return null;
    } finally {
      setRefreshing(false);
    }
  };

  const runAnalysis = async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
    }
    setError("");

    const callAnalyze = async (tokenValue) =>
      analyzeRules({
        file,
        minSupport,
        minConfidence,
        minLift,
        algorithm,
        token: tokenValue,
      });

    try {
      if (!authToken) {
        setAuthError("ยังไม่ได้เข้าสู่ระบบ");
        return;
      }
      if (mustChangePassword) {
        setError("ต้องเปลี่ยนรหัสผ่านก่อนใช้งานการวิเคราะห์");
        return;
      }

      let data = null;
      try {
        data = await callAnalyze(authToken);
      } catch (err) {
        const status = Number(err?.response?.status || 0);
        if (status === 401) {
          const refreshed = await tryRefreshSession();
          if (refreshed?.access_token) {
            data = await callAnalyze(refreshed.access_token);
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }

      if (!data) {
        throw new Error("No analysis response available.");
      }
      setResult(data);
      setLastAnalyzedAt(new Date().toISOString());
    } catch (err) {
      const message = err?.response?.data?.detail || err.message || "Unexpected error";
      setError(message);
      if (String(message).toLowerCase().includes("password change required")) {
        setMustChangePassword(true);
      }
      if (String(message).toLowerCase().includes("authorization") || String(message).toLowerCase().includes("token")) {
        setAuthError("เซสชันหมดอายุหรือยังไม่ได้ล็อกอิน กรุณาเข้าสู่ระบบใหม่");
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (!authToken) {
      return;
    }
    runAnalysis({ silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authToken]);

  useEffect(() => {
    if (!roleInitRef.current) {
      roleInitRef.current = true;
      if (role === "business") {
        setMinSupport(ROLE_DEFAULT_PARAMS.business.minSupport);
        setMinConfidence(ROLE_DEFAULT_PARAMS.business.minConfidence);
        setMinLift(ROLE_DEFAULT_PARAMS.business.minLift);
        setAlgorithm("fpgrowth");
      }
      return;
    }

    setLoginUsername(ROLE_DEFAULT_LOGIN[role].username);
    setLoginPassword(ROLE_DEFAULT_LOGIN[role].password);
    clearSession();
    setAuthError("");
    setPasswordOpMessage("");
    setCurrentPasswordInput("");
    setNewPasswordInput("");
    setConfirmPasswordInput("");
    setSelectedPreset("balanced");
    setActiveView("overview");

    if (role === "business") {
      setMinSupport(ROLE_DEFAULT_PARAMS.business.minSupport);
      setMinConfidence(ROLE_DEFAULT_PARAMS.business.minConfidence);
      setMinLift(ROLE_DEFAULT_PARAMS.business.minLift);
      setAlgorithm("fpgrowth");
      return;
    }

    setAlgorithm("apriori");
  }, [role]);

  const handleLogin = async () => {
    setAuthError("");
    setPasswordOpMessage("");
    try {
      const payload = await loginWithPassword({
        username: loginUsername,
        password: loginPassword,
      });

      persistSession({
        accessToken: payload.access_token,
        user: payload.user,
      });
      setCurrentPasswordInput(loginPassword);
      setNewPasswordInput("");
      setConfirmPasswordInput("");
      if (payload?.user?.must_change_password) {
        setPasswordOpMessage("บัญชีนี้ต้องเปลี่ยนรหัสผ่านก่อนใช้งาน");
      }
    } catch (err) {
      const message = err?.response?.data?.detail || err.message || "Login failed";
      setAuthError(String(message));
      clearSession();
    }
  };

  const handleLogout = async () => {
    try {
      if (authToken) {
        await logoutSessionToken({ token: authToken });
      }
    } catch {
      // Ignore remote logout failure and clear local session regardless.
    } finally {
      try {
        await revokeGoogleIdentitySession();
      } catch {
        // Ignore Google SDK sign-out errors and clear local session regardless.
      }
      clearSession();
      setAuthError("");
      setResult(null);
      setPasswordOpMessage("");
      setCurrentPasswordInput("");
      setNewPasswordInput("");
      setConfirmPasswordInput("");
    }
  };

  const authScreen = !isSessionReady ? (
      <div className="auth-page">
        <div className="auth-bg">
          <div className="auth-orb auth-orb-1" />
          <div className="auth-orb auth-orb-2" />
          <div className="auth-orb auth-orb-3" />
        </div>
        <section className="auth-card">
          <div className="auth-logo">
            <div className="auth-logo-icon">🛒</div>
            <span className="auth-logo-text">Market Basket Analysis</span>
          </div>

          <div>
            <h1>Sign in to continue</h1>
            <p className="auth-subtitle">เลือก Role แล้วเข้าสู่ระบบ Market Basket Analysis Dashboard</p>
          </div>

          <div className="auth-role-grid">
            {ROLE_OPTIONS.map((option) => (
              <button
                key={option.id}
                className={`role-card ${role === option.id ? "active" : ""}`}
                onClick={() => setRole(option.id)}
              >
                <strong>{option.label}</strong>
                <span>{option.description}</span>
              </button>
            ))}
          </div>

          <div className="auth-form-grid">
            <div className="auth-input-row">
              <input
                type="text"
                value={loginUsername}
                onChange={(event) => setLoginUsername(event.target.value)}
                placeholder="Username"
              />
              <input
                type="password"
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                placeholder="Password"
              />
            </div>
            <button className="btn primary" type="button" onClick={handleLogin}>
              Sign In
            </button>
          </div>

          <div className="auth-divider">or</div>

          {hasGoogleAuthConfig ? (
            <div className="google-auth-wrap">
              <div ref={googleButtonRef} className="google-button-slot" />
              {!googleReady && <p className="small-text">กำลังเตรียม Google Sign-In...</p>}
              {googleAuthLoading && <p className="small-text">กำลังเข้าสู่ระบบด้วย Google...</p>}
              {googleInitError && <p className="small-text auth-error">{googleInitError}</p>}
            </div>
          ) : (
            <p className="small-text">
              {googleConfigLoading
                ? "กำลังตรวจสอบ Google Sign-In configuration..."
                : "Google Sign-In ยังไม่เปิดใช้งาน (ตั้งค่า APP_GOOGLE_OAUTH_CLIENT_ID ที่ backend หรือ VITE_GOOGLE_CLIENT_ID ที่ frontend)"}
            </p>
          )}

          {authError && <div className="error-box">{authError}</div>}
        </section>
      </div>
    ) : null;

  const handleLogoutAllSessions = async () => {
    if (!authToken) {
      return;
    }

    try {
      await logoutAllSessions({ token: authToken });
    } catch {
      // Clear local session even if remote request fails.
    } finally {
      try {
        await revokeGoogleIdentitySession();
      } catch {
        // Ignore Google SDK sign-out errors and clear local session regardless.
      }
      clearSession();
      setAuthError("");
      setResult(null);
      setPasswordOpMessage("");
      setCurrentPasswordInput("");
      setNewPasswordInput("");
      setConfirmPasswordInput("");
    }
  };

  const handleChangePassword = async () => {
    setPasswordOpMessage("");
    if (!authToken) {
      setAuthError("ยังไม่ได้เข้าสู่ระบบ");
      return;
    }
    if (!currentPasswordInput.trim() || !newPasswordInput.trim()) {
      setPasswordOpMessage("กรุณากรอกรหัสผ่านปัจจุบันและรหัสผ่านใหม่");
      return;
    }
    if (newPasswordInput !== confirmPasswordInput) {
      setPasswordOpMessage("ยืนยันรหัสผ่านใหม่ไม่ตรงกัน");
      return;
    }

    setPasswordOpLoading(true);
    try {
      await changePassword({
        token: authToken,
        currentPassword: currentPasswordInput,
        newPassword: newPasswordInput,
        logoutAllSessions: true,
      });

      const payload = await loginWithPassword({
        username: authUser?.username || loginUsername,
        password: newPasswordInput,
      });
      persistSession({
        accessToken: payload.access_token,
        user: payload.user,
        authProvider: "password",
      });

      setLoginPassword(newPasswordInput);
      setCurrentPasswordInput(newPasswordInput);
      setNewPasswordInput("");
      setConfirmPasswordInput("");
      setPasswordOpMessage("เปลี่ยนรหัสผ่านสำเร็จ");
    } catch (err) {
      const message = err?.response?.data?.detail || err.message || "Change password failed";
      setPasswordOpMessage(String(message));
    } finally {
      setPasswordOpLoading(false);
    }
  };

  useEffect(() => {
    let active = true;

    const bootstrapSession = async () => {
      try {
        const payload = await tryRefreshSession();
        if (!active || !payload) {
          return;
        }
      } catch {
        // No active refresh cookie; start in signed-out state.
      }
    };

    bootstrapSession();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const graphData = useMemo(() => {
    if (!result?.graph) {
      return {
        nodes: [],
        links: [],
        highlightNodeIds: new Set(),
        labelNodeIds: new Set(),
        minLift: 0,
        maxLift: 1,
        minScore: 0,
        maxScore: 1,
      };
    }

    const rawNodes = result.graph.nodes || [];
    const rawLinks = result.graph.links || [];
    const maxLinks = windowWidth < 900 ? 120 : 220;

    const sortedNodes = [...rawNodes]
      .map((node) => {
        const clusterMeta = classifyNodeCluster(node.label || node.id);
        return {
          ...node,
          clusterKey: clusterMeta.key,
          clusterLabel: clusterMeta.label,
          clusterColor: clusterMeta.color,
        };
      })
      .sort((a, b) => Number(b.score || 0) - Number(a.score || 0));

    const scores = sortedNodes.map((node) => Number(node.score || node.size || 0));
    const backendSizes = sortedNodes.map((node) => Number(node.size || 0));
    const minScore = scores.length ? Math.min(...scores) : 0;
    const maxScore = scores.length ? Math.max(...scores) : 1;
    const scoreRange = Math.max(0.000001, maxScore - minScore);
    const minBackendSize = backendSizes.length ? Math.min(...backendSizes) : 0;
    const maxBackendSize = backendSizes.length ? Math.max(...backendSizes) : 1;
    const sizeRange = Math.max(0.000001, maxBackendSize - minBackendSize);

    const nodes = sortedNodes.map((node) => {
      const supportScore = Number(node.score || node.size || 0);
      const scoreRatio = Math.max(0, Math.min(1, (supportScore - minScore) / scoreRange));
      const sizeRatio = Math.max(0, Math.min(1, (Number(node.size || 0) - minBackendSize) / sizeRange));
      const supportRatio = scoreRange > 0.00001 ? scoreRatio : sizeRatio;
      return {
        ...node,
        supportScore,
        supportRatio,
        // Keep nodes clearly visible and make support differences obvious.
        visualSize: 4 + (Math.pow(supportRatio, 0.72) * 24),
      };
    });

    const nodeById = new Map(nodes.map((node) => [String(node.id), node]));
    const sortedLinks = [...rawLinks]
      .sort((a, b) => Number(b.lift || 0) - Number(a.lift || 0))
      .slice(0, maxLinks)
      .map((link) => {
        const sourceId = String(getNodeId(link.source));
        const targetId = String(getNodeId(link.target));
        return {
          ...link,
          sourceClusterKey: String(nodeById.get(sourceId)?.clusterKey || "others"),
          targetClusterKey: String(nodeById.get(targetId)?.clusterKey || "others"),
        };
      });

    const highlightNodeIds = new Set(nodes.slice(0, 18).map((node) => node.id));
    const labelNodeIds = new Set(nodes.slice(0, 10).map((node) => node.id));
    const lifts = sortedLinks.map((link) => Number(link.lift || 0));
    const minLift = lifts.length ? Math.min(...lifts) : 0;
    const maxLift = lifts.length ? Math.max(...lifts) : 1;

    return {
      nodes,
      links: sortedLinks,
      highlightNodeIds,
      labelNodeIds,
      minLift,
      maxLift,
      minScore,
      maxScore,
    };
  }, [result, windowWidth]);

  const focusNeighborNodeIds = useMemo(() => {
    if (!graphFocusNodeId) {
      return new Set();
    }

    const neighbors = new Set([graphFocusNodeId]);
    graphData.links.forEach((link) => {
      const sourceId = String(getNodeId(link.source));
      const targetId = String(getNodeId(link.target));
      if (sourceId === graphFocusNodeId) {
        neighbors.add(targetId);
      }
      if (targetId === graphFocusNodeId) {
        neighbors.add(sourceId);
      }
    });

    return neighbors;
  }, [graphData, graphFocusNodeId]);

  const graphInsights = useMemo(() => {
    const nodeLabelById = new Map(graphData.nodes.map((node) => [String(node.id), String(node.label || node.id)]));
    const degreeById = new Map();

    graphData.links.forEach((link) => {
      const sourceId = String(getNodeId(link.source));
      const targetId = String(getNodeId(link.target));
      degreeById.set(sourceId, Number(degreeById.get(sourceId) || 0) + 1);
      degreeById.set(targetId, Number(degreeById.get(targetId) || 0) + 1);
    });

    const topNodes = [...degreeById.entries()]
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, 6)
      .map(([nodeId, degree]) => ({
        id: nodeId,
        label: nodeLabelById.get(nodeId) || nodeId,
        degree: Number(degree),
      }));

    const strongestLinks = graphData.links.slice(0, 8).map((link, index) => ({
      id: `${getNodeId(link.source)}-${getNodeId(link.target)}-${index}`,
      pair: `${String(link.sourceLabel || getNodeId(link.source))} -> ${String(link.targetLabel || getNodeId(link.target))}`,
      lift: Number(link.lift || 0),
      confidence: Number(link.confidence || 0),
    }));

    return {
      topNodes,
      strongestLinks,
    };
  }, [graphData]);

  const graphClusterSummary = useMemo(() => {
    const byCluster = new Map();
    graphData.nodes.forEach((node) => {
      const key = String(node.clusterKey || "others");
      const current = byCluster.get(key) || {
        key,
        label: CLUSTER_META_BY_KEY[key]?.label || String(node.clusterLabel || "Others"),
        color: CLUSTER_META_BY_KEY[key]?.color || String(node.clusterColor || "#94a3b8"),
        count: 0,
      };
      current.count += 1;
      byCluster.set(key, current);
    });

    return [...byCluster.values()].sort((a, b) => Number(b.count) - Number(a.count));
  }, [graphData]);

  const clusterCenterByKey = useMemo(() => {
    if (graphLayoutMode !== "semantic") {
      return {};
    }

    const centers = {};
    const clusters = graphClusterSummary;
    const count = Math.max(1, clusters.length);
    const ringRadius = Math.max(130, Math.min(250, graphCanvasWidth * 0.24));

    clusters.forEach((cluster, index) => {
      const angle = ((Math.PI * 2) / count) * index - Math.PI / 2;
      centers[cluster.key] = {
        key: cluster.key,
        x: Math.cos(angle) * ringRadius,
        y: Math.sin(angle) * ringRadius,
        r: Math.max(72, Math.min(128, 64 + cluster.count * 4)),
        label: cluster.label,
        color: cluster.color,
        count: cluster.count,
      };
    });

    return centers;
  }, [graphLayoutMode, graphClusterSummary, graphCanvasWidth]);

  const graphNodeCatalog = useMemo(
    () =>
      [...graphData.nodes]
        .sort((a, b) => Number(b.score || 0) - Number(a.score || 0))
        .map((node) => ({
          id: String(node.id),
          label: String(node.label || node.id),
          clusterKey: String(node.clusterKey || "others"),
          clusterLabel: String(node.clusterLabel || "Others"),
          clusterColor: String(node.clusterColor || "#94a3b8"),
          score: Number(node.score || 0),
        })),
    [graphData]
  );

  const resetGraphViewport = () => {
    if (!graphRef.current) {
      return;
    }
    setGraphFocusNodeId("");
    setGraphFocusClusterKey("");
    graphRef.current.zoomToFit(560, 68);
  };

  const focusGraphNode = (node) => {
    if (!node || !graphRef.current) {
      return;
    }
    setGraphFocusNodeId(String(node.id));
    setGraphFocusClusterKey(String(node.clusterKey || ""));
    graphRef.current.centerAt(node.x || 0, node.y || 0, 560);
    graphRef.current.zoom(2.35, 560);
  };

  useEffect(() => {
    if (!graphRef.current || graphData.nodes.length === 0) {
      return;
    }

    const graph = graphRef.current;
    if (graphLayoutMode === "semantic") {
      graph.d3Force("charge")?.strength(-760 * graphSpread);
      graph.d3Force("link")?.distance((link) => {
        const lift = Number(link?.lift || 1);
        return Math.max(180, (280 - lift * 12) * graphSpread);
      });
    } else {
      graph.d3Force("charge")?.strength(-900 * graphSpread);
      graph.d3Force("link")?.distance((link) => {
        const lift = Number(link?.lift || 1);
        return Math.max(210, (350 - lift * 16) * graphSpread);
      });
    }
    graph.d3ReheatSimulation();

    const timer = setTimeout(() => {
      graph.zoomToFit(700, 70);
    }, 500);

    return () => clearTimeout(timer);
  }, [graphData, graphSpread, graphLayoutMode]);

  useEffect(() => {
    if (!graphFocusNodeId) {
      return;
    }
    const nodeExists = graphData.nodes.some((node) => String(node.id) === String(graphFocusNodeId));
    if (!nodeExists) {
      setGraphFocusNodeId("");
    }
  }, [graphData, graphFocusNodeId]);

  useEffect(() => {
    if (!graphFocusClusterKey) {
      return;
    }
    const exists = graphData.nodes.some((node) => String(node.clusterKey || "") === graphFocusClusterKey);
    if (!exists) {
      setGraphFocusClusterKey("");
    }
  }, [graphData, graphFocusClusterKey]);

  const graphWidth = graphCanvasWidth;
  const graphHeight = graphCanvasWidth < 760 ? 500 : 620;

  useEffect(() => {
    if (!canUseDeepViews && activeView === "graph") {
      setActiveView("overview");
      return;
    }
    if (!isAdmin && activeView === "governance") {
      setActiveView("overview");
    }
  }, [activeView, canUseDeepViews, isAdmin]);

  const viewTabs = useMemo(() => {
    const tabs = [
      { id: "overview", label: "Overview" },
      { id: "rules", label: canUseDeepViews ? "Rules Table" : "Recommendation Table" },
    ];
    if (canUseDeepViews) {
      tabs.push({ id: "graph", label: "Network Graph" });
    }
    if (isAdmin) {
      tabs.push({ id: "governance", label: "Governance" });
    }
    return tabs;
  }, [canUseDeepViews, isAdmin]);

  const workflowStep = useMemo(() => {
    if (!isSessionReady || mustChangePassword) {
      return 1;
    }
    if (loading) {
      return 4;
    }
    if (result) {
      return 4;
    }
    return 3;
  }, [isSessionReady, mustChangePassword, loading, result]);

  const actionCards = useMemo(() => {
    const backendRecommendations = result?.business_recommendations || [];
    if (backendRecommendations.length > 0) {
      return backendRecommendations.map((item, idx) => ({
        id: `${item.antecedents}-${item.consequents}-${idx}`,
        pair: `${item.antecedents} -> ${item.consequents}`,
        impact: Number(item.impact_score || 0),
        priority: item.priority || "Low",
        lift: Number(item.lift || 0),
        confidence: Number(item.confidence || 0),
        support: Number(item.support || 0),
        recommendationType: item.recommendation_type || "Recommendation",
      }));
    }

    const rules = result?.rules || [];
    return rules.slice(0, 40).map((rule, idx) => {
      const lift = Number(rule.lift || 0);
      const confidence = Number(rule.confidence || 0);
      const support = Number(rule.support || 0);
      const impact = (lift * 45) + (confidence * 35) + (support * 20);
      const priority = impact >= 120 ? "High" : impact >= 80 ? "Medium" : "Low";
      return {
        id: `${rule.antecedents}-${rule.consequents}-${idx}`,
        pair: `${rule.antecedents} -> ${rule.consequents}`,
        impact,
        priority,
        lift,
        confidence,
        support,
        recommendationType: priority === "High" ? "Bundle Promotion" : "Cross-sell Campaign",
      };
    });
  }, [result]);

  const filteredRules = useMemo(() => {
    const text = searchText.trim().toLowerCase();
    return (result?.rules || []).filter((rule) => {
      const antecedents = String(rule.antecedents || "");
      const consequents = String(rule.consequents || "");
      const support = Number(rule.support || 0);
      const confidence = Number(rule.confidence || 0);
      const lift = Number(rule.lift || 0);

      const textPass =
        !text || antecedents.toLowerCase().includes(text) || consequents.toLowerCase().includes(text);

      return (
        textPass &&
        support >= filterSupport &&
        confidence >= filterConfidence &&
        lift >= filterLift
      );
    });
  }, [result, searchText, filterSupport, filterConfidence, filterLift]);

  const filteredActions = useMemo(() => {
    const text = searchText.trim().toLowerCase();
    return actionCards.filter((action) => {
      const textPass = !text || action.pair.toLowerCase().includes(text);
      const metricPass =
        action.support >= filterSupport &&
        action.confidence >= filterConfidence &&
        action.lift >= filterLift;
      const priorityPass =
        filterPriority === "all" || action.priority.toLowerCase() === filterPriority.toLowerCase();

      return textPass && metricPass && priorityPass;
    });
  }, [actionCards, searchText, filterSupport, filterConfidence, filterLift, filterPriority]);

  const handleExportRulesCsv = () => {
    const rows = canUseDeepViews ? filteredRules : filteredActions;
    const columns = canUseDeepViews
      ? [
          { key: "antecedents", label: "Antecedents" },
          { key: "consequents", label: "Consequents" },
          { key: "support", label: "Support" },
          { key: "confidence", label: "Confidence" },
          { key: "lift", label: "Lift" },
        ]
      : [
          { key: "pair", label: "Pair" },
          { key: "impact", label: "ImpactScore" },
          { key: "priority", label: "Priority" },
          { key: "recommendationType", label: "RecommendationType" },
          { key: "support", label: "Support" },
          { key: "confidence", label: "Confidence" },
          { key: "lift", label: "Lift" },
        ];

    const csv = createCsvText(rows, columns);
    downloadBlob(csv, "association-results.csv", "text/csv;charset=utf-8;");
  };

  const handleExportRulesJson = () => {
    const rows = canUseDeepViews ? filteredRules : filteredActions;
    const json = JSON.stringify(rows, null, 2);
    downloadBlob(json, "association-results.json", "application/json;charset=utf-8;");
  };

  if (!isSessionReady) {
    return authScreen;
  }

  return (
    <div className="page">
      <div className="noise-layer" />

      {/* ── Topbar ── */}
      <nav className="topbar">
        <div className="topbar-brand">
          <div className="topbar-icon">🛒</div>
          <span className="topbar-title">Market Basket Analysis</span>
        </div>

        <div className="topbar-divider" />

        <div className="topbar-stats">
          {result && (
            <>
              <div className="topbar-stat">
                <span className="topbar-stat-label">Receipts</span>
                <span className="topbar-stat-value">{formatNumber(result?.summary?.total_receipts)}</span>
              </div>
              <div className="topbar-stat">
                <span className="topbar-stat-label">Products</span>
                <span className="topbar-stat-value">{formatNumber(result?.summary?.unique_products)}</span>
              </div>
              <div className="topbar-stat">
                <span className="topbar-stat-label">Rules</span>
                <span className="topbar-stat-value">{formatNumber(result?.summary?.rules_found)}</span>
              </div>
              <div className="topbar-stat">
                <span className="topbar-stat-label">Algorithm</span>
                <span className="topbar-stat-value">{result?.parameters?.algorithm || algorithm}</span>
              </div>
            </>
          )}
          {!result && <span className="topbar-stat"><span className="topbar-stat-label">Ready to analyze</span></span>}
        </div>

        <div className="topbar-end">
          {refreshing && <span className="small-text">Refreshing session...</span>}
          <div className="topbar-user">
            <div className="topbar-avatar">{(authUser?.username || "?")[0].toUpperCase()}</div>
            <span className="topbar-username">{authUser?.username || "-"}</span>
            <span className={`role-badge ${authUser?.role || role}`}>{authUser?.role || role}</span>
          </div>
          {isGoogleSession && (
            <button className="topbar-btn" type="button" onClick={revokeGoogleIdentitySession}>
              Sign out Google
            </button>
          )}
          <button className="topbar-btn" type="button" onClick={handleLogoutAllSessions} disabled={!authToken}>
            Logout All
          </button>
          <button className="topbar-btn" type="button" onClick={handleLogout} disabled={!authToken}>
            Sign Out
          </button>
        </div>
      </nav>

      <section className="workspace-shell">
        {/* ── Sidebar ── */}
        <aside className="deck-column">

          {/* Role */}
          <div className="sidebar-section">
            <span className="sidebar-label">Audience Mode</span>
            <div className="role-grid">
              {ROLE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  className={`role-card ${role === option.id ? "active" : ""}`}
                  onClick={() => setRole(option.id)}
                >
                  <strong>{option.label}</strong>
                  <span>{option.description}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="sidebar-sep" />

          {/* Workflow */}
          <div className="sidebar-section">
            <span className="sidebar-label">Workflow</span>
            <div className="workflow-grid">
              {[
                { n: 1, title: "Authenticate", detail: isSessionReady ? `Signed in as ${authUser?.username || "user"}` : "Login to get started" },
                { n: 2, title: "Select Data", detail: file ? `File: ${file.name}` : "Using default dataset" },
                { n: 3, title: "Tune Parameters", detail: canTune ? "Adjust Support / Confidence / Lift" : "Business preset active" },
                { n: 4, title: "Analyze & Act", detail: result ? `Last run: ${formatTimestamp(lastAnalyzedAt)}` : "Run analysis to see rules" },
              ].map(({ n, title, detail }) => (
                <article key={n} className={`workflow-card ${workflowStep >= n ? "done" : ""}`}>
                  <div className="workflow-step-num">{n}</div>
                  <div className="workflow-card-body">
                    <h3>{title}</h3>
                    <p>{detail}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>

          <div className="sidebar-sep" />

          {/* Controls */}
          <div className="controls">

            {/* Upload */}
            <div className="ctrl-block">
              <span className="ctrl-label">Dataset</span>
              <input
                id="fileInput"
                type="file"
                accept=".csv"
                onChange={(event) => setFile(event.target.files?.[0] || null)}
              />
              <p className="small-text">
                {file ? `Using: ${file.name}` : "Default: check_correctness.csv"}
              </p>
            </div>

            {/* Re-login in sidebar */}
            <div className="ctrl-block">
              <span className="ctrl-label">Re-authenticate</span>
              <div className="login-grid">
                <div className="login-inputs">
                  <input
                    type="text"
                    value={loginUsername}
                    onChange={(event) => setLoginUsername(event.target.value)}
                    placeholder="username"
                  />
                  <input
                    type="password"
                    value={loginPassword}
                    onChange={(event) => setLoginPassword(event.target.value)}
                    placeholder="password"
                  />
                </div>
                <div className="login-actions">
                  <button className="btn ghost" type="button" onClick={handleLogin}>
                    Login
                  </button>
                  <button
                    className="btn ghost"
                    onClick={() => {
                      setFile(null);
                      const input = document.getElementById("fileInput");
                      if (input) input.value = "";
                    }}
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="session-info">
                <span className={`session-tag ${isSessionReady ? "ok" : "warn"}`}>
                  {isSessionReady ? "● Session Active" : "● No Session"}
                </span>
                {mustChangePassword && <span className="session-tag warn">⚠ Change Password</span>}
              </div>
              {authError && <span className="small-text auth-error">{authError}</span>}
            </div>

            {mustChangePassword && (
              <div className="password-change-panel">
                <span className="ctrl-label">Password Reset Required</span>
                <div className="password-change-grid">
                  <input
                    type="password"
                    value={currentPasswordInput}
                    onChange={(event) => setCurrentPasswordInput(event.target.value)}
                    placeholder="Current password"
                  />
                  <input
                    type="password"
                    value={newPasswordInput}
                    onChange={(event) => setNewPasswordInput(event.target.value)}
                    placeholder="New password"
                  />
                  <input
                    type="password"
                    value={confirmPasswordInput}
                    onChange={(event) => setConfirmPasswordInput(event.target.value)}
                    placeholder="Confirm new password"
                  />
                  <button className="btn primary" type="button" disabled={passwordOpLoading} onClick={handleChangePassword}>
                    {passwordOpLoading ? "Updating..." : "Change Password"}
                  </button>
                </div>
                <p className="small-text">Min 10 chars · upper + lower + digit + special</p>
                {passwordOpMessage && <span className="small-text auth-error">{passwordOpMessage}</span>}
              </div>
            )}

            {/* Sliders */}
            <div className="ctrl-block">
              <span className="ctrl-label">Parameters {!canTune ? "· Preset" : ""}</span>
              <div className="slider-grid">
                <div className="slider-row">
                  <div className="slider-header">
                    <span className="slider-name">Min Support</span>
                    <span className="slider-value">{minSupport.toFixed(3)}</span>
                  </div>
                  <input type="range" min="0.001" max="0.1" step="0.001" value={minSupport} disabled={!canTune}
                    onChange={(event) => setMinSupport(Number(event.target.value))} />
                </div>
                <div className="slider-row">
                  <div className="slider-header">
                    <span className="slider-name">Min Confidence</span>
                    <span className="slider-value">{minConfidence.toFixed(2)}</span>
                  </div>
                  <input type="range" min="0.05" max="1" step="0.01" value={minConfidence} disabled={!canTune}
                    onChange={(event) => setMinConfidence(Number(event.target.value))} />
                </div>
                <div className="slider-row">
                  <div className="slider-header">
                    <span className="slider-name">Min Lift</span>
                    <span className="slider-value">{minLift.toFixed(2)}</span>
                  </div>
                  <input type="range" min="1" max="5" step="0.05" value={minLift} disabled={!canTune}
                    onChange={(event) => setMinLift(Number(event.target.value))} />
                </div>
              </div>
            </div>

            {/* Presets */}
            <div className="ctrl-block">
              <span className="ctrl-label">Quick Presets</span>
              <div className="preset-grid">
                {PARAMETER_PRESETS.map((preset) => (
                  <button key={preset.id} type="button"
                    className={`preset-card ${selectedPreset === preset.id ? "active" : ""}`}
                    disabled={!canTune} onClick={() => applyPreset(preset.id)}>
                    <strong>{preset.label}</strong>
                    <span>{preset.description}</span>
                    <small>S {preset.minSupport} · C {preset.minConfidence} · L {preset.minLift}</small>
                  </button>
                ))}
              </div>
            </div>

            {/* Algorithm */}
            <div className="ctrl-block">
              <span className="ctrl-label">Algorithm</span>
              <div className="algorithm-row">
                <select id="algorithmMode" value={algorithm} disabled={!canTune}
                  onChange={(event) => setAlgorithm(event.target.value)}>
                  {ALGORITHM_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>{option.label}</option>
                  ))}
                </select>
              </div>
              {!canTune && <p className="small-text">Business mode uses FP-Growth preset</p>}
            </div>

            {/* Run */}
            <div className="actions">
              <button className="btn primary analyze-btn" disabled={loading || !canRunAnalysis} onClick={() => runAnalysis()}>
                {loading ? "⏳ Analyzing..." : "▶ Run Analysis"}
              </button>
              <button className="btn ghost" onClick={() => { setFile(null); const i = document.getElementById("fileInput"); if (i) i.value = ""; }}>
                ✕
              </button>
            </div>

            {error && <div className="error-box">{error}</div>}

            <div className="status-strip">
              <span className={`status-pill ${isSessionReady ? "ok" : "warn"}`}>
                {isSessionReady ? "Ready" : "Login Required"}
              </span>
              <span className={`status-pill ${mustChangePassword ? "warn" : "ok"}`}>
                {mustChangePassword ? "Pwd Required" : "Auth OK"}
              </span>
              <span className="status-pill info">{formatTimestamp(lastAnalyzedAt)}</span>
            </div>
          </div>
        </aside>

        <main className="insight-column">
          <section className="summary-grid">
            <article className="panel stat-card">
              <div className="stat-card-icon blue">🧾</div>
              <p>Total Receipts</p>
              <h3>{formatNumber(result?.summary?.total_receipts)}</h3>
            </article>
            <article className="panel stat-card">
              <div className="stat-card-icon green">📦</div>
              <p>Unique Products</p>
              <h3>{formatNumber(result?.summary?.unique_products)}</h3>
            </article>
            <article className="panel stat-card">
              <div className="stat-card-icon amber">⚡</div>
              <p>Rules Found</p>
              <h3>{formatNumber(result?.summary?.rules_found)}</h3>
            </article>
            <article className="panel stat-card">
              <div className="stat-card-icon cyan">🗂️</div>
              <p>Data Source</p>
              <h3 className="truncate">{result?.source || "—"}</h3>
            </article>
          </section>

          <div className="view-switcher panel">
            {viewTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`view-chip ${activeView === tab.id ? "active" : ""}`}
                onClick={() => setActiveView(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeView === "overview" && (
            <>
              <section className="panel action-center">
                <div className="action-head">
                  <h2>Action Center</h2>
                  <p>
                    {isBusiness
                      ? "ข้อเสนอที่พร้อมนำไปทำแคมเปญหรือจัดวางสินค้า"
                      : "กฎเด่นที่มีโอกาสสร้างผลลัพธ์ทางธุรกิจสูง"}
                  </p>
                </div>
                <div className="action-grid">
                  {filteredActions.length === 0 ? (
                    <div className="empty-state">ยังไม่มีคำแนะนำเชิงธุรกิจในเงื่อนไขปัจจุบัน</div>
                  ) : (
                    filteredActions.slice(0, isBusiness ? 8 : 6).map((action) => (
                      <article className="action-card" key={action.id}>
                        <span className={`pill ${action.priority.toLowerCase()}`}>{action.priority}</span>
                        <h3>{action.pair}</h3>
                        <p>Impact Score: {formatMetric(action.impact, 1)}</p>
                        <p>{action.recommendationType}</p>
                        <p>
                          Lift {formatMetric(action.lift, 2)} | Confidence {formatMetric(action.confidence, 2)}
                        </p>
                      </article>
                    ))
                  )}
                </div>
              </section>

              <section className="panel top-products">
                <h2>Top 5 สินค้าขายดี</h2>
                <div className="chips">
                  {(result?.summary?.top_products || []).length === 0 ? (
                    <div className="empty-state">รันวิเคราะห์ก่อนเพื่อดูสินค้าขายดี</div>
                  ) : (
                    (result?.summary?.top_products || []).map((item) => (
                      <div className="chip" key={item.name}>
                        <span>{item.name}</span>
                        <strong>{formatNumber(item.count)}</strong>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </>
          )}

          {activeView === "rules" &&
            (canUseDeepViews ? (
              <section className="panel table-panel">
                <h2>Association Rules</h2>
                <div className="table-toolbar">
                  <input
                    type="text"
                    placeholder="ค้นหา antecedents หรือ consequents"
                    value={searchText}
                    onChange={(event) => setSearchText(event.target.value)}
                  />
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.001"
                    value={filterSupport}
                    onChange={(event) => setFilterSupport(Number(event.target.value || 0))}
                    placeholder="Min support"
                  />
                  <input
                    type="number"
                    min="0"
                    max="1"
                    step="0.01"
                    value={filterConfidence}
                    onChange={(event) => setFilterConfidence(Number(event.target.value || 0))}
                    placeholder="Min confidence"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={filterLift}
                    onChange={(event) => setFilterLift(Number(event.target.value || 0))}
                    placeholder="Min lift"
                  />
                  <button className="btn ghost" onClick={handleExportRulesCsv}>Download CSV</button>
                  <button className="btn ghost" onClick={handleExportRulesJson}>Download JSON</button>
                </div>
                <p className="small-text">พบ {formatNumber(filteredRules.length)} กฎ หลังจากกรอง</p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Antecedents (ถ้าซื้อ...)</th>
                        <th>Consequents (จะซื้อ...)</th>
                        <th>Support</th>
                        <th>Confidence</th>
                        <th>Lift</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRules.slice(0, 250).map((rule, idx) => (
                        <tr key={`${rule.antecedents}-${rule.consequents}-${idx}`}>
                          <td>{rule.antecedents}</td>
                          <td>{rule.consequents}</td>
                          <td>{formatMetric(rule.support, 4)}</td>
                          <td>{formatMetric(rule.confidence, 4)}</td>
                          <td>{formatMetric(rule.lift, 4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : (
              <section className="panel table-panel">
                <h2>Business Recommendation Table</h2>
                <div className="table-toolbar business-table-toolbar">
                  <input
                    type="text"
                    placeholder="ค้นหาคู่สินค้าที่แนะนำ"
                    value={searchText}
                    onChange={(event) => setSearchText(event.target.value)}
                  />
                  <select
                    value={filterPriority}
                    onChange={(event) => setFilterPriority(event.target.value)}
                  >
                    <option value="all">All Priority</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={filterLift}
                    onChange={(event) => setFilterLift(Number(event.target.value || 0))}
                    placeholder="Min lift"
                  />
                  <button className="btn ghost" onClick={handleExportRulesCsv}>Download CSV</button>
                  <button className="btn ghost" onClick={handleExportRulesJson}>Download JSON</button>
                </div>
                <p className="small-text">พบ {formatNumber(filteredActions.length)} คำแนะนำ หลังจากกรอง</p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>คู่สินค้าที่แนะนำ</th>
                        <th>Impact Score</th>
                        <th>Priority</th>
                        <th>Type</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredActions.slice(0, 60).map((action) => (
                        <tr key={action.id}>
                          <td>{action.pair}</td>
                          <td>{formatMetric(action.impact, 1)}</td>
                          <td>{action.priority}</td>
                          <td>{action.recommendationType}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ))}

          {activeView === "graph" && canUseDeepViews && (
            <section className="panel graph-panel">
              <div className="graph-head">
                <div>
                  <h2>Network Graph</h2>
                  <p className="graph-subtitle">Top Links by Lift | ขนาด Node = ระดับ Support</p>
                </div>
                <span className="graph-badge">Lift Priority View</span>
              </div>

              <div className="graph-kpi-row">
                <article className="graph-kpi-card">
                  <span>Visible Nodes</span>
                  <strong>{formatNumber(graphData.nodes.length)}</strong>
                  <small>Top products by support</small>
                </article>
                <article className="graph-kpi-card">
                  <span>Visible Links</span>
                  <strong>{formatNumber(graphData.links.length)}</strong>
                  <small>Sorted by lift</small>
                </article>
                <article className="graph-kpi-card">
                  <span>Lift Range</span>
                  <strong>{formatMetric(graphData.minLift, 2)} - {formatMetric(graphData.maxLift, 2)}</strong>
                  <small>Higher = stronger association</small>
                </article>
                <article className="graph-kpi-card">
                  <span>Support Range</span>
                  <strong>{formatMetric(graphData.minScore, 4)} - {formatMetric(graphData.maxScore, 4)}</strong>
                  <small>Drives node size</small>
                </article>
              </div>

              <div className="graph-toolbar">
                <label>
                  Layout Mode
                  <select
                    value={graphLayoutMode}
                    onChange={(event) => {
                      setGraphLayoutMode(event.target.value);
                      setGraphFocusClusterKey("");
                      setGraphFocusNodeId("");
                    }}
                    className="graph-select"
                  >
                    <option value="semantic">Semantic Clusters</option>
                    <option value="organic">Organic Network</option>
                  </select>
                </label>
                <label>
                  Label Mode
                  <select
                    value={graphLabelMode}
                    onChange={(event) => setGraphLabelMode(event.target.value)}
                    className="graph-select"
                  >
                    <option value="focus">Focus Only (Hover/Click)</option>
                    <option value="smart">Smart (Top + Hover + Focus)</option>
                    <option value="all">All Nodes</option>
                  </select>
                </label>
                <label>
                  Node Spacing {graphSpread.toFixed(1)}x
                  <input
                    type="range"
                    min="1"
                    max="2"
                    step="0.1"
                    value={graphSpread}
                    onChange={(event) => setGraphSpread(Number(event.target.value))}
                    className="graph-spacing-slider"
                  />
                </label>
                <button type="button" className="btn ghost graph-reset-btn" onClick={resetGraphViewport}>
                  Reset View
                </button>
              </div>
              <p className="graph-hint">
                Tip: คลิก node เพื่อโฟกัสความสัมพันธ์รอบสินค้า | เลื่อนเมาส์เพื่อซูม | Drag เพื่อเลื่อนผืนกราฟ
              </p>
              {graphLayoutMode === "semantic" && graphClusterSummary.length > 0 && (
                <div className="cluster-legend">
                  {graphClusterSummary.map((cluster) => {
                    const isActive = graphFocusClusterKey === cluster.key;
                    return (
                      <button
                        type="button"
                        key={cluster.key}
                        className={`cluster-chip ${isActive ? "active" : ""}`}
                        onClick={() => {
                          setGraphFocusNodeId("");
                          setGraphFocusClusterKey(isActive ? "" : cluster.key);
                        }}
                      >
                        <span className="cluster-dot" style={{ backgroundColor: cluster.color }} />
                        <strong>{cluster.label}</strong>
                        <small>{formatNumber(cluster.count)} nodes</small>
                      </button>
                    );
                  })}
                </div>
              )}

              {graphData.nodes.length === 0 ? (
                <div className="empty-state">ยังไม่พบความสัมพันธ์ภายใต้พารามิเตอร์ปัจจุบัน</div>
              ) : (
                <div className="graph-wrap" ref={graphContainerRef}>
                  <div className="graph-canvas-shell">
                    <ForceGraph2D
                      ref={graphRef}
                      graphData={graphData}
                      width={graphWidth}
                      height={graphHeight}
                      nodeLabel={(node) => `${node.label} | support: ${formatMetric(node.supportScore || node.score, 4)}`}
                      nodeVal={(node) => {
                        const baseSize = Number(node.visualSize || 8);
                        const nodeId = String(node.id);
                        const nodeClusterKey = String(node.clusterKey || "");
                        if (graphFocusClusterKey && nodeClusterKey !== graphFocusClusterKey) {
                          return baseSize * 0.72;
                        }
                        if (!graphFocusNodeId) {
                          return baseSize;
                        }
                        return focusNeighborNodeIds.has(nodeId) ? baseSize * 1.3 : baseSize * 0.72;
                      }}
                      nodeRelSize={3.6}
                      nodeColor={(node) => {
                        const clusterColor = String(node.clusterColor || "#94a3b8");
                        const nodeClusterKey = String(node.clusterKey || "");
                        if (graphFocusClusterKey && nodeClusterKey !== graphFocusClusterKey) {
                          return hexToRgba(clusterColor, 0.16);
                        }
                        if (graphFocusNodeId && !focusNeighborNodeIds.has(String(node.id))) {
                          return hexToRgba(clusterColor, 0.2);
                        }
                        return clusterColor;
                      }}
                      linkWidth={(link) => {
                        const lift = Number(link.lift || 1);
                        const denominator = Math.max(0.0001, graphData.maxLift - graphData.minLift);
                        const normalized = (lift - graphData.minLift) / denominator;
                        const sourceClusterKey = String(link.sourceClusterKey || "");
                        const targetClusterKey = String(link.targetClusterKey || "");
                        if (
                          graphFocusClusterKey &&
                          sourceClusterKey !== graphFocusClusterKey &&
                          targetClusterKey !== graphFocusClusterKey
                        ) {
                          return 0.22;
                        }
                        if (graphFocusNodeId) {
                          const sourceId = String(getNodeId(link.source));
                          const targetId = String(getNodeId(link.target));
                          if (sourceId !== graphFocusNodeId && targetId !== graphFocusNodeId) {
                            return 0.25;
                          }
                        }
                        return 0.8 + normalized * 2.4;
                      }}
                      linkColor={(link) => {
                        const sourceId = String(getNodeId(link.source));
                        const targetId = String(getNodeId(link.target));
                        const sourceClusterKey = String(link.sourceClusterKey || "");
                        const targetClusterKey = String(link.targetClusterKey || "");
                        if (
                          graphFocusClusterKey &&
                          sourceClusterKey !== graphFocusClusterKey &&
                          targetClusterKey !== graphFocusClusterKey
                        ) {
                          return "rgba(148, 163, 184, 0.1)";
                        }
                        if (graphFocusNodeId && sourceId !== graphFocusNodeId && targetId !== graphFocusNodeId) {
                          return "rgba(148, 163, 184, 0.14)";
                        }
                        const lift = Number(link.lift || 1);
                        const denominator = Math.max(0.0001, graphData.maxLift - graphData.minLift);
                        const normalized = (lift - graphData.minLift) / denominator;
                        const color = interpolateColor(normalized);
                        return color.replace("rgb", "rgba").replace(")", `, ${0.2 + normalized * 0.38})`);
                      }}
                      linkCurvature={0.06}
                      linkDirectionalArrowLength={0}
                      linkDirectionalArrowRelPos={1}
                      linkDirectionalParticles={0}
                      onEngineTick={() => {
                        if (graphLayoutMode !== "semantic") {
                          return;
                        }
                        graphData.nodes.forEach((node) => {
                          const center = clusterCenterByKey[String(node.clusterKey || "")];
                          if (!center || typeof node.x !== "number" || typeof node.y !== "number") {
                            return;
                          }
                          node.x += (center.x - node.x) * 0.02;
                          node.y += (center.y - node.y) * 0.02;
                        });
                      }}
                      onNodeHover={(node) => setGraphHoveredNodeId(node ? String(node.id) : "")}
                      onNodeClick={(node) => focusGraphNode(node)}
                      onBackgroundClick={() => {
                        setGraphFocusNodeId("");
                        setGraphFocusClusterKey("");
                      }}
                      onRenderFramePre={(ctx, globalScale) => {
                        if (graphLayoutMode !== "semantic") {
                          return;
                        }
                        Object.values(clusterCenterByKey).forEach((center) => {
                          const isActive = !graphFocusClusterKey || center.key === graphFocusClusterKey;
                          ctx.beginPath();
                          ctx.arc(center.x, center.y, center.r, 0, 2 * Math.PI);
                          ctx.fillStyle = hexToRgba(center.color, isActive ? 0.06 : 0.02);
                          ctx.fill();
                          ctx.lineWidth = 1;
                          ctx.strokeStyle = hexToRgba(center.color, isActive ? 0.26 : 0.1);
                          ctx.stroke();

                          if (globalScale >= 1.4) {
                            ctx.font = `700 ${Math.max(9, 11 / globalScale)}px Plus Jakarta Sans`;
                            const textWidth = ctx.measureText(center.label).width;
                            ctx.fillStyle = hexToRgba(center.color, 0.95);
                            ctx.fillText(center.label, center.x - textWidth / 2, center.y - center.r - 6);
                          }
                        });
                      }}
                      nodeCanvasObjectMode={() => "after"}
                      nodeCanvasObject={(node, ctx, globalScale) => {
                        const nodeId = String(node.id);
                        const isHighlight = graphData.highlightNodeIds.has(node.id);
                        const isFocused = graphFocusNodeId && nodeId === graphFocusNodeId;
                        const isHovered = graphHoveredNodeId && nodeId === graphHoveredNodeId;
                        const shouldLabel =
                          graphLabelMode === "all" ||
                          isFocused ||
                          isHovered ||
                          (graphLabelMode === "smart" && graphData.labelNodeIds.has(node.id));

                        if (!shouldLabel && globalScale < 1.7) {
                          return;
                        }

                        const label = String(node.label || "");
                        const fontSize = isFocused ? Math.max(11, 14 / globalScale) : isHighlight ? Math.max(10, 13 / globalScale) : Math.max(9, 11 / globalScale);
                        ctx.font = `600 ${fontSize}px Plus Jakarta Sans`;

                        const textWidth = ctx.measureText(label).width;
                        const paddingX = 4;
                        const bgX = node.x - textWidth / 2 - paddingX;
                        const bgY = node.y + Number(node.visualSize || node.size || 8) * 0.34;
                        const bgW = textWidth + paddingX * 2;
                        const bgH = fontSize + 4;

                        ctx.fillStyle = isFocused ? "rgba(255, 255, 255, 0.9)" : "rgba(248, 250, 252, 0.82)";
                        ctx.fillRect(bgX, bgY, bgW, bgH);

                        ctx.fillStyle = isFocused || isHighlight ? "#0f172a" : "#1e293b";
                        ctx.fillText(label, node.x - textWidth / 2, bgY + fontSize);
                      }}
                      cooldownTicks={280}
                      backgroundColor="rgba(248, 251, 255, 0.98)"
                    />
                  </div>
                </div>
              )}

              {graphData.nodes.length > 0 && (
                <div className="graph-insights">
                  <article>
                    <h3>Top Connected Products</h3>
                    <ul className="graph-insight-list">
                      {graphInsights.topNodes.map((item) => (
                        <li key={item.id}>
                          <span>{item.label}</span>
                          <strong>{item.degree} links</strong>
                        </li>
                      ))}
                    </ul>
                  </article>
                  <article>
                    <h3>Strongest Pairs (Lift)</h3>
                    <ul className="graph-insight-list">
                      {graphInsights.strongestLinks.map((item) => (
                        <li key={item.id}>
                          <span>{item.pair}</span>
                          <strong>L {formatMetric(item.lift, 2)}</strong>
                        </li>
                      ))}
                    </ul>
                  </article>
                  <article>
                    <h3>All Nodes (Readable Index)</h3>
                    <ul className="graph-insight-list graph-node-catalog">
                      {graphNodeCatalog.map((item) => (
                        <li key={item.id}>
                          <span className="graph-node-name">{item.label}</span>
                          <span
                            className={`graph-cluster-pill ${item.clusterKey}`}
                            style={{ "--cluster-color": item.clusterColor }}
                          >
                            <span className="graph-cluster-dot-inline" />
                            {item.clusterLabel}
                          </span>
                          <strong className="graph-node-score">score {formatMetric(item.score, 3)}</strong>
                        </li>
                      ))}
                    </ul>
                  </article>
                </div>
              )}
            </section>
          )}

          {activeView === "governance" && isAdmin && (
            <section className="panel governance-panel">
              <h2>Governance Snapshot</h2>
              <div className="governance-grid">
                <article>
                  <h3>Access Control</h3>
                  <p>Role Mode: Admin (Full Scope)</p>
                </article>
                <article>
                  <h3>Model Threshold</h3>
                  <p>
                    Support {formatMetric(minSupport, 3)} | Confidence {formatMetric(minConfidence, 2)} | Lift {formatMetric(minLift, 2)}
                  </p>
                </article>
                <article>
                  <h3>Run Health</h3>
                  <p>{error ? "พบข้อผิดพลาดล่าสุด" : "การวิเคราะห์พร้อมใช้งาน"}</p>
                </article>
              </div>
            </section>
          )}
        </main>
      </section>
    </div>
  );
}

export default App;
