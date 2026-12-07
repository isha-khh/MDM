import axios from "axios";

const baseURL = import.meta.env.DEV ? "" : window.location.origin;

const apiClient = axios.create({
  baseURL,
  withCredentials: true, // always send HttpOnly cookies
  headers: { "Content-Type": "application/json" },
});

// The backend answers 401 both when the session is invalid and when a signed-in
// user lacks the module permission for the call (many handlers write 401 for
// either). Redirecting on every 401 sent such users to /login, which bounced
// them straight back to /dashboard — an endless reload loop. So on a 401 ask
// /api/me whether the session is still good; only an invalid session leaves.
let sessionCheck: Promise<boolean> | null = null;

function sessionStillValid(): Promise<boolean> {
  if (!sessionCheck) {
    // axios itself, not apiClient: a 401 here must not re-enter the interceptor.
    sessionCheck = axios
      .get("/api/me", { baseURL, withCredentials: true })
      .then(() => true, (e) => e?.response?.status !== 401)
      .finally(() => { sessionCheck = null; });
  }
  return sessionCheck;
}

// Response interceptor — redirect to login when the session is gone
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const path = window.location.pathname;
    const url: string = error.config?.url ?? "";
    if (error.response?.status === 401 && path !== "/login" && path !== "/setup" && url !== "/api/me") {
      if (!(await sessionStillValid())) {
        window.location.href = "/login";
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;
