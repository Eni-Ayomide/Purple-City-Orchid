import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { ProfileRepository } from "../src/db/profile-repository.js";
import type { PublicProfileRepository } from "../src/db/public-profile-repository.js";
import type { UserRepository } from "../src/db/user-repository.js";
import type { ApplicationUser } from "../src/types/account.js";
import type { FirebaseIdentity, FirebaseTokenVerifier } from "../src/types/auth.js";
import type { DiscoveryCandidate } from "../src/types/discovery.js";
import type { UserProfile } from "../src/types/profile.js";

const identityA: FirebaseIdentity = {
  uid: "firebase-uid-a",
  email: "person-a@example.test",
  emailVerified: true,
};

const accountA: ApplicationUser = {
  id: "application-user-a",
  email: identityA.email,
  emailVerified: true,
  createdAt: new Date("2026-10-16T00:00:00.000Z"),
  updatedAt: new Date("2026-10-16T00:00:00.000Z"),
};

function profileFor(userId: string): UserProfile {
  return {
    id: "profile-" + userId,
    userId,
    displayName: "Person " + userId,
    dateOfBirth: new Date("1999-05-20T00:00:00.000Z"),
    bio: null,
    gender: null,
    university: null,
    interests: [],
    createdAt: new Date("2026-11-04T00:00:00.000Z"),
    updatedAt: new Date("2026-11-04T00:00:00.000Z"),
  };
}

function candidateFor(userId: string, dateOfBirth: Date): DiscoveryCandidate {
  return {
    userId,
    displayName: "Candidate " + userId,
    dateOfBirth,
    bio: "Hello there",
    gender: "female",
    university: "Example University",
    interests: ["music"],
    photos: [{ id: "photo-1", position: 0 }],
  };
}

function yearsAgoUtc(years: number): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate()));
}

function makeUserRepository(overrides: Partial<UserRepository> = {}): UserRepository {
  return {
    syncFromFirebase: vi.fn(async () => accountA),
    findByFirebaseUid: vi.fn(async () => accountA),
    ...overrides,
  };
}

function makeProfileRepository(overrides: Partial<ProfileRepository> = {}): ProfileRepository {
  return {
    findByUserId: vi.fn(async (userId: string) => profileFor(userId) as UserProfile | null),
    upsertForUser: vi.fn(async (userId: string, _input) => profileFor(userId)),
    ...overrides,
  };
}

function makePublicProfileRepository(
  candidate: DiscoveryCandidate | null = candidateFor("application-user-b", yearsAgoUtc(28)),
): PublicProfileRepository {
  return {
    findByUserId: vi.fn(async (_userId: string) => candidate),
  };
}

function makeVerifier(): FirebaseTokenVerifier {
  return vi.fn(async (_idToken: string) => identityA);
}

function makeApp(options: {
  userRepository?: UserRepository;
  profileRepository?: ProfileRepository;
  publicProfileRepository?: PublicProfileRepository;
} = {}) {
  return createApp({
    firebaseTokenVerifier: makeVerifier(),
    userRepository: options.userRepository ?? makeUserRepository(),
    profileRepository: options.profileRepository ?? makeProfileRepository(),
    publicProfileRepository: options.publicProfileRepository ?? makePublicProfileRepository(),
  });
}

const AUTH = "Bearer valid-token";

describe("GET /api/v1/users/:userId/profile access", () => {
  it("returns 401 without a token and never reaches the repository", async () => {
    const publicProfileRepository = makePublicProfileRepository();

    const response = await request(makeApp({ publicProfileRepository })).get(
      "/api/v1/users/application-user-b/profile",
    );

    expect(response.status).toBe(401);
    expect(publicProfileRepository.findByUserId).not.toHaveBeenCalled();
  });

  it("checks authentication before validating the user id", async () => {
    const publicProfileRepository = makePublicProfileRepository();

    const response = await request(makeApp({ publicProfileRepository })).get(
      "/api/v1/users/" + "x".repeat(101) + "/profile",
    );

    expect(response.status).toBe(401);
    expect(publicProfileRepository.findByUserId).not.toHaveBeenCalled();
  });

  it("requires the viewer to have a profile", async () => {
    const publicProfileRepository = makePublicProfileRepository();
    const profileRepository = makeProfileRepository({ findByUserId: vi.fn(async () => null) });

    const response = await request(makeApp({ profileRepository, publicProfileRepository }))
      .get("/api/v1/users/application-user-b/profile")
      .set("Authorization", AUTH);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("PROFILE_REQUIRED");
    expect(publicProfileRepository.findByUserId).not.toHaveBeenCalled();
  });

  it("returns 404 USER_NOT_PROVISIONED when the caller has no application account", async () => {
    const userRepository = makeUserRepository({ findByFirebaseUid: vi.fn(async () => null) });
    const publicProfileRepository = makePublicProfileRepository();

    const response = await request(makeApp({ userRepository, publicProfileRepository }))
      .get("/api/v1/users/application-user-b/profile")
      .set("Authorization", AUTH);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("USER_NOT_PROVISIONED");
    expect(publicProfileRepository.findByUserId).not.toHaveBeenCalled();
  });

  it("returns 404 USER_NOT_FOUND for an unknown user or one without a profile", async () => {
    const publicProfileRepository = makePublicProfileRepository(null);

    const response = await request(makeApp({ publicProfileRepository }))
      .get("/api/v1/users/no-such-user/profile")
      .set("Authorization", AUTH);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("USER_NOT_FOUND");
  });

  it.each(["x".repeat(101), "%20"])("rejects an invalid user id without touching the repository: %s", async (userId) => {
    const publicProfileRepository = makePublicProfileRepository();

    const response = await request(makeApp({ publicProfileRepository }))
      .get("/api/v1/users/" + userId + "/profile")
      .set("Authorization", AUTH);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
    expect(publicProfileRepository.findByUserId).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/users/:userId/profile result", () => {
  it("looks up the user id from the URL and returns an age calculated from the date of birth", async () => {
    const publicProfileRepository = makePublicProfileRepository(
      candidateFor("application-user-b", yearsAgoUtc(28)),
    );

    const response = await request(makeApp({ publicProfileRepository }))
      .get("/api/v1/users/application-user-b/profile")
      .set("Authorization", AUTH);

    expect(response.status).toBe(200);
    expect(publicProfileRepository.findByUserId).toHaveBeenCalledWith("application-user-b");
    expect(response.body.data.profile.userId).toBe("application-user-b");
    expect(response.body.data.profile.age).toBe(28);
  });

  it("never exposes the date of birth or any field outside the public view", async () => {
    const candidate = {
      ...candidateFor("application-user-b", new Date("1999-05-20T00:00:00.000Z")),
      email: "secret@example.test",
      photos: [{ id: "photo-1", position: 0, storageKey: "users/application-user-b/photos/secret.jpg" }],
    } as DiscoveryCandidate;
    const publicProfileRepository = makePublicProfileRepository(candidate);

    const response = await request(makeApp({ publicProfileRepository }))
      .get("/api/v1/users/application-user-b/profile")
      .set("Authorization", AUTH);

    expect(response.status).toBe(200);
    const profile = response.body.data.profile;
    expect(Object.keys(profile).sort()).toEqual(
      ["age", "bio", "displayName", "gender", "interests", "photos", "university", "userId"].sort(),
    );
    expect(Object.keys(profile.photos[0]).sort()).toEqual(["id", "position"]);

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("dateOfBirth");
    expect(serialized).not.toContain("1999-05-20");
    expect(serialized).not.toContain("secret@example.test");
    expect(serialized).not.toContain("secret.jpg");
  });
});