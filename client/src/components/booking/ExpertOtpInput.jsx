import { useRef } from "react";

export default function ExpertOtpInput({
  value,
  onChange,
  disabled = false
}) {
  const inputRef = useRef(null);

  return (
    <div className="expert-otp-container">

      <label htmlFor="expert-verification-otp">
        Verification code
      </label>

      <div
        className="expert-otp-input"
        onClick={() => inputRef.current?.focus()}
      >
        <input
          ref={inputRef}
          id="expert-verification-otp"
          className="expert-otp-native"
          type="text"
          value={value}
          onChange={event =>
            onChange(
              event.target.value
                .replace(/\D/g, "")
                .slice(0, 6)
            )
          }
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          disabled={disabled}
          autoFocus
        />

        <div
          className="expert-otp-digits"
          aria-hidden="true"
        >
          {Array.from({ length: 6 }, (_, index) => (
            <span
              key={index}
              className={[
                "expert-otp-digit",
                value[index] ? "filled" : "",
                index === value.length ? "current" : ""
              ].filter(Boolean).join(" ")}
            >
              {value[index] || "–"}
            </span>
          ))}
        </div>
      </div>

      <small>
        Enter or paste the six-digit code from your email.
      </small>

    </div>
  );
}