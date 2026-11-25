import { PasswordResetForm } from "@/components/password-reset-form";

export default function ResetPasswordPage() {
  return (
    <main className="password-change-page">
      <section className="login-card password-change-card">
        <div className="login-card-heading">
          <span className="login-eyebrow">DUPFIMS</span>
          <h1>Reset your password</h1>
          <p>Use the one-time token issued by your System Administrator.</p>
        </div>
        <PasswordResetForm />
      </section>
    </main>
  );
}
