import axios from "axios";

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || "").trim();

const apiClient = axios.create({
  baseURL: apiBaseUrl || undefined,
  withCredentials: true,
});

export const loginWithPassword = async ({ username, password }) => {
  const { data } = await apiClient.post("/api/auth/login", {
    username,
    password,
  });

  return data;
};

export const loginWithGoogle = async ({ idToken, preferredRole }) => {
  const { data } = await apiClient.post("/api/auth/google", {
    id_token: idToken,
    preferred_role: preferredRole || null,
  });
  return data;
};

export const fetchGoogleAuthConfig = async () => {
  const { data } = await apiClient.get("/api/auth/google/config");
  return data;
};

export const refreshSessionToken = async () => {
  const { data } = await apiClient.post("/api/auth/refresh", {});
  return data;
};

export const logoutSessionToken = async ({ token }) => {
  const { data } = await apiClient.post(
    "/api/auth/logout",
    {},
    {
      headers: {
        Authorization: token ? `Bearer ${token}` : "",
      },
    }
  );
  return data;
};

export const logoutAllSessions = async ({ token }) => {
  const { data } = await apiClient.post(
    "/api/auth/logout-all",
    {},
    {
      headers: {
        Authorization: token ? `Bearer ${token}` : "",
      },
    }
  );
  return data;
};

export const changePassword = async ({ token, currentPassword, newPassword, logoutAllSessions: shouldLogoutAll }) => {
  const { data } = await apiClient.post(
    "/api/auth/change-password",
    {
      current_password: currentPassword,
      new_password: newPassword,
      logout_all_sessions: Boolean(shouldLogoutAll),
    },
    {
      headers: {
        Authorization: token ? `Bearer ${token}` : "",
      },
    }
  );
  return data;
};

export const analyzeRules = async ({ file, minSupport, minConfidence, minLift, algorithm, token }) => {
  const formData = new FormData();
  if (file) {
    formData.append("file", file);
  }
  formData.append("min_support", String(minSupport));
  formData.append("min_confidence", String(minConfidence));
  formData.append("min_lift", String(minLift));
  formData.append("algorithm", String(algorithm || "apriori"));

  const { data } = await apiClient.post("/api/analyze", formData, {
    headers: {
      "Content-Type": "multipart/form-data",
      Authorization: token ? `Bearer ${token}` : "",
    },
  });

  return data;
};
