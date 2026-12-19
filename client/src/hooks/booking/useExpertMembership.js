import {
  useCallback,
  useEffect,
  useState
} from "react";

import { useLocation } from "react-router-dom";

import { useAuth } from "../../context/AuthContext";

import {
  getExpertMembershipStatus
} from "../../services/booking/expertMembership.service";

export default function useExpertMembership({
  workspace = false
} = {}) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const refreshPath =
  workspace && pathname.startsWith("/expert/workspace")
    ? "/expert/workspace"
    : pathname;

  const userId =
    user?.user_id ||
    user?.userId ||
    user?.id ||
    null;

  const [result, setResult] = useState(null);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const refresh = useCallback(() => {
    setRefreshVersion(current => current + 1);
  }, []);

  useEffect(() => {
    if (!userId) {
      setResult(null);
      return;
    }

    const controller = new AbortController();

    const loadMembership = async () => {
      try {
        const membership =
          await getExpertMembershipStatus({
            signal: controller.signal
          });

        if (!controller.signal.aborted) {
          setResult({
            userId,
            membership,
            error: ""
          });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({
            userId,
            membership: null,
            error:
              error?.response?.data?.message ||
              "Unable to load expert membership."
          });
        }
      }
    };

    loadMembership();

    window.addEventListener("focus", loadMembership);

    return () => {
      controller.abort();
      window.removeEventListener("focus", loadMembership);
    };
 }, [userId, refreshPath, refreshVersion]);

  const currentResult =
    userId && result?.userId === userId
      ? result
      : null;

  const membership =
    currentResult?.membership || null;

  return {
    membership,

    loading:
      Boolean(userId) && !currentResult,

    error:
      currentResult?.error || "",

    showExpertDashboard:
      membership?.showExpertDashboard === true,

    refresh
  };
}