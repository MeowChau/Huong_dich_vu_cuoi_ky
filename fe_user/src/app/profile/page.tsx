import { cookies } from "next/headers";
import { ACCESS_COOKIE, btlEnabled } from "@/lib/api/config";
import { BtlProgress } from "@/components/learning/btl-progress";
import { gateway } from "@/lib/api/btl";
import { requireApiUser } from "@/lib/api/server";
import { profileDetail } from "@/lib/api/learning";
import { AvatarUploader } from "./avatar-uploader";
import { PersonalInfoForm } from "./personal-info-form";
import { ChangePasswordForm, DeleteAccountSection } from "./settings-forms";
import { ProfileTabs } from "./profile-tabs";
import { userDisplayName } from "@/lib/user-display";

export default async function ProfilePage() {
  const user = await requireApiUser();
  if (btlEnabled) {
    const token = (await cookies()).get(ACCESS_COOKIE)?.value;
    const summary = await gateway<{currentHskLevel:number;targetHskLevel:number;spiritStoneBalance:number;studyDays:number;checkedInToday:boolean}>("/learning/v1/profiles/me", { token });
    return <section className="hsk-panel max-w-3xl space-y-5">
      <h1 className="hsk-section-title">Hồ sơ học viên</h1>
      <dl className="grid gap-4 sm:grid-cols-2">
        <div><dt className="text-sm text-slate">Học viên</dt><dd className="font-semibold text-ink">{userDisplayName(user)}</dd></div>
        <div><dt className="text-sm text-slate">Email</dt><dd className="font-semibold text-ink">{user.email}</dd></div>
        <div><dt className="text-sm text-slate">Trình độ hiện tại</dt><dd className="font-semibold text-ink">HSK {summary.currentHskLevel}</dd></div>
        <div><dt className="text-sm text-slate">Mục tiêu</dt><dd className="font-semibold text-ink">HSK {summary.targetHskLevel}</dd></div>
        <div><dt className="text-sm text-slate">Số dư Linh Thạch</dt><dd className="font-semibold text-brand">{summary.spiritStoneBalance.toLocaleString("vi-VN")}</dd></div>
      </dl>
      <BtlProgress current={summary.currentHskLevel} target={summary.targetHskLevel} initialDays={summary.studyDays} initialCheckIn={summary.checkedInToday} />
    </section>;
  }
  const profile = profileDetail(user);

  if (!profile) return <p className="text-sm text-slate"> Không tìm thấy hồ sơ. </p>;

  const displayName = userDisplayName(user);
  const initials = displayName.trim().split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase();

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-2xl border border-[var(--mist)] bg-surface p-6 shadow-card dark:border-slate/20 dark:bg-navy-deep">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <AvatarUploader currentUrl={profile.avatar_url} initials={initials} />
          <div className="text-left sm:text-right">
            <p className="font-display text-lg font-bold text-[var(--ink)] dark:text-white">
              {displayName}
            </p>
            <p className="text-xs uppercase tracking-wide text-[var(--slate-soft)]">{profile.role === "student" ? "Học viên" : profile.role === "teacher" ? "Giáo viên" : "Quản trị viên"}</p>
            {profile.display_id && (
              <p className="mt-1 text-xs text-slate">Mã học viên: <span className="font-mono font-semibold text-ink">{profile.display_id}</span></p>
            )}
          </div>
        </div>

        <ProfileTabs
          personalInfo={
            <PersonalInfoForm key={profile.userid} profile={profile} />
          }
          settings={
            <div className="flex flex-col gap-6">

              <div className="border-t border-[var(--mist)] pt-6">
                <h3 className="mb-3 text-sm font-bold text-[var(--ink)] dark:text-white"> Đổi mật khẩu </h3>
                <ChangePasswordForm />
              </div>
              <div className="border-t border-[var(--mist)] pt-6">
                <DeleteAccountSection />
              </div>
            </div>
          }
        />
      </div>
    </div>
  );
}
