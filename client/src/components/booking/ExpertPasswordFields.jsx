import { useState } from "react";
import {
  CheckCircle2,
  XCircle,
  Eye,
  EyeOff
} from "lucide-react";

export function getExpertPasswordRules(password) {
  return [
    {
      label: "At least 12 characters",
      valid: password.length >= 12
    },
    {
      label: "At least one uppercase letter",
      valid: /[A-Z]/.test(password)
    },
    {
      label: "At least one lowercase letter",
      valid: /[a-z]/.test(password)
    },
    {
      label: "At least one number",
      valid: /[0-9]/.test(password)
    },
    {
      label: "At least one special character",
      valid: /[^A-Za-z0-9\s]/.test(password)
    },
    {
      label: "Maximum 72 UTF-8 bytes",
      valid:
        password.length > 0 &&
        new TextEncoder().encode(password).length <= 72
    }
  ];
}

export function isExpertPasswordValid(password) {
  return getExpertPasswordRules(password)
    .every(rule => rule.valid);
}

export default function ExpertPasswordFields({
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmPasswordChange,
  disabled = false
}) {
  const [visible, setVisible] = useState(false);

  const rules = getExpertPasswordRules(password);

  const satisfied = rules.filter(
    rule => rule.valid
  ).length;

  const matches =
    password.length > 0 &&
    password === confirmPassword;

  return (
    <div className="expert-password-fields">

      <label>
        Create expert password

        <div className="expert-password-input">
          <input
            type={visible ? "text" : "password"}
            value={password}
            onChange={event =>
              onPasswordChange(event.target.value)
            }
            autoComplete="new-password"
            maxLength={72}
            required
            disabled={disabled}
          />

          <button
            type="button"
            className="expert-password-toggle"
            aria-label={
              visible ? "Hide passwords" : "Show passwords"
            }
            aria-pressed={visible}
            onClick={() => setVisible(value => !value)}
          >
            {visible
              ? <EyeOff size={18} />
              : <Eye size={18} />}
          </button>
        </div>
      </label>

      <div className="expert-password-checklist">

        <div className="expert-password-checklist-header">
          <strong>Password requirements</strong>
          <span>{satisfied}/{rules.length}</span>
        </div>

        <div
          className="expert-password-strength"
          aria-hidden="true"
        >
          {rules.map((rule, index) => (
            <span
              key={rule.label}
              className={
                index < satisfied ? "satisfied" : ""
              }
            />
          ))}
        </div>

        {rules.map(rule => (
          <div
            key={rule.label}
            className={`expert-password-rule ${
              rule.valid ? "valid" : "invalid"
            }`}
          >
            {rule.valid
              ? <CheckCircle2 size={16} />
              : <XCircle size={16} />}

            <span>{rule.label}</span>
          </div>
        ))}

      </div>

      <label>
        Confirm expert password

        <input
          type={visible ? "text" : "password"}
          value={confirmPassword}
          onChange={event =>
            onConfirmPasswordChange(event.target.value)
          }
          autoComplete="new-password"
          maxLength={72}
          required
          disabled={disabled}
        />
      </label>

      <div
        className={`expert-password-rule ${
          matches ? "valid" : "invalid"
        }`}
      >
        {matches
          ? <CheckCircle2 size={16} />
          : <XCircle size={16} />}

        <span>Passwords match</span>
      </div>

    </div>
  );
}