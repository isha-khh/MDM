import axios from "axios";
import { loginPath } from "./loginPath";

const baseURL = import.meta.env.DEV ? "" : window.location.origin;

const apiClient = axios.create({
  baseURL,
  withCredentials: true, // always send HttpOnly cookies
  headers: { "Content-Type": "application/json" },
});

// Response interceptor — auto redirect to login on 401
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Only redirect if not already on a signed-out page. /api/me is how the
      // app asks "am I signed in?" — ProtectedRoute handles that answer, and a
      // full page load here would lose the address the user asked for.
      const { pathname, search } = window.location;
      const signedOutPage = ["/login", "/logged-out", "/setup"].includes(pathname);
      if (!signedOutPage && error.config?.url !== "/api/me") {
        window.location.href = loginPath(pathname + search);
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;
