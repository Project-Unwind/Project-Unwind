import {
  LayoutDashboard,
  UserRound,
  Settings,
  ArrowLeft,
  LogOut,
  ShieldCheck
} from "lucide-react";

import {
  NavLink
} from "react-router-dom";

const BASE = "/expert/workspace";

const navigation = [
  {
    label: "Dashboard",
    path: BASE,
    icon: LayoutDashboard,
    end: true
  },
  {
    label: "Professional profile",
    path: `${BASE}/profile`,
    icon: UserRound
  },
  {
    label: "Account settings",
    path: `${BASE}/settings`,
    icon: Settings
  }
];

export default function ExpertWorkspaceSidebar({
  membership,
  onLogout,
  onExit,
  busy = false
}) {
  return (
    <aside className="expert-workspace-sidebar">

      <div className="expert-workspace-brand">
        <strong>UNWIND</strong>
        <span>EXPERT WORKSPACE</span>
      </div>

      <div className="expert-sidebar-identity">
        <div className="expert-sidebar-avatar">
          {membership.displayName?.[0]?.toUpperCase() || "E"}
        </div>

        <div>
          <strong>
            {membership.displayName || "Expert"}
          </strong>

          <small>
            <ShieldCheck size={13} />
            Expert member
          </small>
        </div>
      </div>

      <nav aria-label="Expert navigation">
        {navigation.map(item => {
          const Icon = item.icon;

          return (
            <NavLink
              key={item.path}
              to={item.path}
              end={item.end}
              className={({ isActive }) =>
                `expert-sidebar-link ${
                  isActive ? "active" : ""
                }`
              }
            >
              <Icon size={19} />
              {item.label}
            </NavLink>
          );
        })}
      </nav>

      <div className="expert-sidebar-bottom">
        <button
          type="button"
          disabled={busy}
          onClick={onExit}
          className="expert-sidebar-link"
        >
          <ArrowLeft size={18} />
          UNWIND Dashboard
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onLogout}
          className="expert-sidebar-link expert-sidebar-logout"
        >
          <LogOut size={18} />
          Expert logout
        </button>
      </div>

    </aside>
  );
}