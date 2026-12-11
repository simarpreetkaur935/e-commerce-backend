import mongoose, { Document, Schema } from "mongoose";

export interface ITeam extends Document {
  parent_id: mongoose.Types.ObjectId;
  child_id: mongoose.Types.ObjectId;
  status: Boolean;
}

const teamSchema = new Schema<ITeam>(
  {
    parent_id: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    child_id: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    status: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  },
);

teamSchema.index({ child_id: 1 }, { unique: true });
teamSchema.index({ parent_id: 1 });

const Team = mongoose.model<ITeam>("Team", teamSchema);

export default Team;
