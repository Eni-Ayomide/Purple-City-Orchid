import { prisma } from "./prisma.js";
import type { DiscoveryCandidate } from "../types/discovery.js";

export interface PublicProfileRepository {
  findByUserId(userId: string): Promise<DiscoveryCandidate | null>;
}

export const prismaPublicProfileRepository: PublicProfileRepository = {
  async findByUserId(userId) {
    const row = await prisma.userProfile.findUnique({
      where: { userId },
      select: {
        userId: true,
        displayName: true,
        dateOfBirth: true,
        bio: true,
        gender: true,
        university: true,
        interests: true,
        user: {
          select: {
            photos: {
              orderBy: { position: "asc" },
              select: { id: true, position: true },
            },
          },
        },
      },
    });

    if (!row) {
      return null;
    }

    return {
      userId: row.userId,
      displayName: row.displayName,
      dateOfBirth: row.dateOfBirth,
      bio: row.bio,
      gender: row.gender,
      university: row.university,
      interests: row.interests,
      photos: row.user.photos,
    };
  },
};