import { ApiError } from "../errors/api-error.js";
import type { ProfileRepository } from "../db/profile-repository.js";
import type { PublicProfileRepository } from "../db/public-profile-repository.js";
import { toPublicProfile, type PublicProfile } from "./discovery-service.js";
import { UserService } from "./user-service.js";

export class PublicProfileService {
  constructor(
    private readonly userService: UserService,
    private readonly profileRepository: ProfileRepository,
    private readonly publicProfileRepository: PublicProfileRepository,
  ) {}

  async getPublicProfile(firebaseUid: string, targetUserId: string): Promise<PublicProfile> {
    const user = await this.userService.getByFirebaseUid(firebaseUid);

    const ownProfile = await this.profileRepository.findByUserId(user.id);
    if (!ownProfile) {
      throw new ApiError(403, "PROFILE_REQUIRED", "Create a profile before viewing other profiles.");
    }

    const candidate = await this.publicProfileRepository.findByUserId(targetUserId);
    if (!candidate) {
      throw new ApiError(404, "USER_NOT_FOUND", "No such user.");
    }

    return toPublicProfile(candidate);
  }
}