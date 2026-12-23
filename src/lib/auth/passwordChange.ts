import bcrypt from "bcryptjs";
import User from "@/models/User";

export function isStrongPassword(password: string) {
  return (
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

export async function changeUserPassword(
  userId: string,
  currentPassword: string | undefined,
  newPassword: string,
) {
  if (!newPassword) {
    return {
      ok: false as const,
      status: 400,
      error: "New password is required",
    };
  }

  if (!isStrongPassword(newPassword)) {
    return {
      ok: false as const,
      status: 400,
      error: "New password does not meet complexity requirements",
    };
  }

  const user = await User.findById(userId);
  if (!user) {
    return { ok: false as const, status: 404, error: "User not found" };
  }

  const hadPassword = !!user.password;
  if (hadPassword) {
    if (!currentPassword) {
      return {
        ok: false as const,
        status: 400,
        error: "Current password is required to set a new one",
      };
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      return {
        ok: false as const,
        status: 400,
        error: "Incorrect current password",
      };
    }
  }

  // Keep hashing centralized in the User model pre-save hook.
  user.password = newPassword;
  await user.save();

  // Invalidate every existing session (other devices and any copied token).
  await User.updateOne(
    { _id: user._id },
    { $inc: { "moderation.sessionVersion": 1 } },
  );

  return {
    ok: true as const,
    status: 200,
    message: `Password ${hadPassword ? "changed" : "set"} successfully`,
  };
}
