import type { Prisma } from "@prisma/client";

/**
 * Builds a Prisma `where` filter for searching verified, active doctors.
 * Tokenizes `q` (splitting on spaces and dots so e.g. "Dr.Umer Farooq" matches
 * "Dr. Umer Farooq") and matches every token against name, qualifications,
 * specialty, or clinic.
 */
export function buildDoctorSearchWhere(filters: {
  q?: string;
  specialtySlug?: string;
  citySlug?: string;
  mode?: "video" | "clinic";
}): Prisma.DoctorProfileWhereInput {
  const where: Prisma.DoctorProfileWhereInput = {
    active: true,
    verifiedStatus: "APPROVED",
  };

  const rawTokens = (filters.q ?? "")
    .replace(/\./g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  // Drop standalone "dr" when combined with other words so "Dr.Umer" matches both "Dr. Umer" and "Umer".
  const tokens =
    rawTokens.length > 1
      ? rawTokens.filter((t) => t.toLowerCase() !== "dr")
      : rawTokens;

  if (tokens.length > 0) {
    where.AND = tokens.map((token) => ({
      OR: [
        { user: { name: { contains: token, mode: "insensitive" } } },
        { qualifications: { contains: token, mode: "insensitive" } },
        { clinic: { contains: token, mode: "insensitive" } },
        { specialties: { some: { specialty: { nameEn: { contains: token, mode: "insensitive" } } } } },
      ],
    }));
  }

  if (filters.specialtySlug) {
    where.specialties = { some: { specialty: { slug: filters.specialtySlug } } };
  }
  if (filters.citySlug) {
    where.city = { slug: filters.citySlug };
  }
  if (filters.mode === "video") where.modes = { has: "VIDEO" };
  if (filters.mode === "clinic") where.modes = { has: "CLINIC" };

  return where;
}
