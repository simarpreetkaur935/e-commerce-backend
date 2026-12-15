import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import mongoose from "mongoose";

import User from "../Model/User.model";
import { NextFunction, Request, Response } from "express";
import UserRole from "../Model/UserRole.model";
import Team from "../Model/Team.model";
import { sendEmail } from "../../services/mail/mail.service";
import Role from "../Model/Role.model";
//create user
export const createUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  let session: mongoose.ClientSession | undefined;

  try {
    // 1. Get logged-in user's ID
    const parentId = req.user!.id;

    // 3. Get details from request body
    const { name, email, phone, role } = req.body;

    // 4. Generate temporary password
    const temporaryPassword = randomBytes(32).toString("base64url");

    // 5. Hash temporary password
    const hashedPassword = await bcrypt.hash(temporaryPassword, 10);

    // 6. Start MongoDB transaction
    session = await mongoose.startSession();

    let user: InstanceType<typeof User> | undefined;
    let team: InstanceType<typeof Team> | undefined;

    await session.withTransaction(async () => {
      // Create user
      const createdUsers = await User.create(
        [
          {
            name,
            email,
            phone,
            password: hashedPassword,
            isVerified: false,
          },
        ],
        { session },
      );

      user = createdUsers[0];

      // Assign role to user
      await UserRole.create(
        [
          {
            user_id: user._id,
            role_id: role._id,
          },
        ],
        { session },
      );

      // Create team relationship
      const createdTeams = await Team.create(
        [
          {
            parent_id: parentId,
            child_id: user._id,
          },
        ],
        { session },
      );

      team = createdTeams[0];
    });

    if (!user || !team) {
      throw new Error("Team member creation failed.");
    }

    // 7. Send credentials through email
    let emailDelivered = true;

    try {
      await sendEmail(
        user.email,
        "Your team account credentials",
        "team-member-credentials.hbs",
        {
          name: user.name,
          email: user.email,
          temporaryPassword,
          role: role.name,
        },
      );
    } catch (emailError) {
      emailDelivered = false;

      console.error("Team member credentials email failed:", emailError);
    }

    // 8. Send response
    return res.status(201).json({
      success: true,
      message: emailDelivered
        ? "Team member created successfully. Credentials sent by email."
        : "Team member created successfully, but credentials email could not be delivered.",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
      },
      teamId: team._id,
      role: {
        id: role._id,
        name: role.name,
        slug: role,
      },
      emailDelivered,
    });
  } catch (error) {
    return next(error);
  } finally {
    await session?.endSession();
  }
};

// export const updateUser = async (
//   req: Request,
//   res: Response,
//   next: NextFunction,
// ) => {
//   try {
//     // 1. Get user ID from params
//     const { id } = req.params;

//     // 2. Get details from request body
//     const { name, role } = req.body;

//     // 3. Update user
//     const user = await User.findByIdAndUpdate(
//       id,
//       { name },
//       {
//         new: true,
//         runValidators: true,
//       },
//     );

//     if (!user) {
//       return res.status(404).json({
//         success: false,
//         message: "User not found",
//       });
//     }

//     // 4. Update role
//     const updatedRole = await UserRole.findOneAndUpdate(
//       { user_id: id },
//       { role_id: role },
//       {
//         new: true,
//         runValidators: true,
//       },
//     );

//     if (!updatedRole) {
//       return res.status(404).json({
//         success: false,
//         message: "User role not found",
//       });
//     }

//     // 5. Send response
//     return res.status(200).json({
//       success: true,
//       message: "Team member updated successfully",
//       user: {
//         id: user._id,
//         name: user.name,
//       },
//       role: updatedRole,
//     });
//   } catch (error) {
//     return next(error);
//   }
// };

// =========================
// GET MY PROFILE
// =========================

export const getMyProfile = async (req: Request, res: Response) => {
  try {
    const userId = (
      req as Request & {
        user?: { id: string };
      }
    ).user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const user = await User.findById(userId).select(
      "-password -refreshToken -resetPasswordOtp -resetPasswordOtpExpires",
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    return res.status(200).json({
      success: true,
      user,
    });
  } catch (error) {
    console.error("Get Profile Error:", error);

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

export const updateMyProfile = async (req: Request, res: Response) => {
  try {
    // 1. Get user ID
    const userId = req.params.id || req.user!.id;

    // 2. Get details from request body
    const { name, phone, avatar, address, role } = req.body;

    // 3. Update user
    const user = await User.findByIdAndUpdate(
      userId,
      { name, phone, avatar, address },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // 4. Update role if provided
    let roleChanged = false;

    if (role) {
      // Find existing role mapping
      const existingUserRole = await UserRole.findOne({
        user_id: userId,
      });

      if (!existingUserRole) {
        return res.status(404).json({
          success: false,
          message: "User role not found",
        });
      }

      // Check whether role has changed
      roleChanged = existingUserRole.role_id.toString() !== role;

      if (roleChanged) {
        // Find new role details
        const roleDetails = await Role.findById(role);

        if (!roleDetails) {
          return res.status(404).json({
            success: false,
            message: "Role not found",
          });
        }

        // Update role mapping
        const updatedRole = await UserRole.findOneAndUpdate(
          { user_id: userId },
          { role_id: role },
          {
            new: true,
            runValidators: true,
          },
        );

        if (!updatedRole) {
          return res.status(404).json({
            success: false,
            message: "Role update failed",
          });
        }

        // 5. Send email if role changed
        try {
          await sendEmail(
            user.email,
            "Your Role Has Been Updated",
            "team.update.hbs",
            {
              name: user.name,
              email: user.email,
              role: roleDetails.name,
            },
          );
        } catch (emailError) {
          console.error("Role update email failed:", emailError);
        }
      }
    }

    // 6. Send response
    return res.status(200).json({
      success: true,
      message: "User updated successfully",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        avatar: user.avatar,
        address: user.address,
      },
      roleChanged,
    });
  } catch (error) {
    console.error("Update User Error:", error);

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};

// =========================
// CHANGE PASSWORD
// =========================

export const changePassword = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    const { currentPassword, newPassword, confirmPassword } = req.body;

    // Check if new password and confirm password match
    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "New passwords do not match",
      });
    }

    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const isPasswordCorrect = await bcrypt.compare(
      currentPassword,
      user.password,
    );

    if (!isPasswordCorrect) {
      return res.status(400).json({
        success: false,
        message: "Current password is incorrect",
      });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    user.password = hashedPassword;

    // Invalidate refresh token
    user.refreshToken = undefined;

    await user.save();

    return res.status(200).json({
      success: true,
      message: "Password changed successfully",
    });
  } catch (error) {
    console.error("Change Password Error:", error);

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
// =========================
// DELETE MY ACCOUNT
// =========================

export const deleteMyAccount = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    await User.findByIdAndDelete(userId);

    res.clearCookie("refreshToken", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
    });

    return res.status(200).json({
      success: true,
      message: "Account deleted successfully",
    });
  } catch (error) {
    console.error("Delete Account Error:", error);

    return res.status(500).json({
      success: false,
      message: "Server error",
    });
  }
};
//del user
export const deleteUser = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // 1. Find the user and mark as deleted
    const user = await User.findOneAndUpdate(
      {
        _id: id,
        deletedAt: null,
      },
      {
        $set: {
          deletedAt: new Date(),
        },
      },
      {
        new: true,
        runValidators: true,
      },
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // 2. Deactivate the user's team relationship
    await Team.updateMany({ child_id: id }, { $set: { status: "INACTIVE" } });

    return res.status(200).json({
      success: true,
      message: "User deleted successfully",
    });
  } catch (error: any) {
    console.error("Delete User Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to delete user",
    });
  }
};
