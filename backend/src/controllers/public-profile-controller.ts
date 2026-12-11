import type { Request, RequestHandler } from "express";
import { ApiError } from "../errors/api-error.js";
import { PublicProfileService } from "../services/public-profile-service.js";
import type { FirebaseIdentity } from "../types/auth.js";

function getFirebaseIdentity(request: Request): FirebaseIdentity {
  if (!request.firebaseIdentity) {
    throw new ApiError(401, "UNAUTHENTICATED", "A valid Firebase ID token is required.");
  }

  return request.firebaseIdentity;
}

function getTargetUserId(request: Request): string {
  const userId = request.params["userId"];
  if (typeof userId !== "string" || userId.trim().length === 0 || userId.length > 100) {
    throw new ApiError(400, "VALIDATION_ERROR", "A valid user id is required.");
  }

  return userId;
}

export function createPublicProfileController(publicProfileService: PublicProfileService): {
  get: RequestHandler;
} {
  return {
    get: async (request, response) => {
      const profile = await publicProfileService.getPublicProfile(
        getFirebaseIdentity(request).uid,
        getTargetUserId(request),
      );
      response.status(200).json({ data: { profile } });
    },
  };
}