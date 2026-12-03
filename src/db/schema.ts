import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  PlantCareProfile,
  ScanCareGuide,
  ScanCommonDisease,
} from '../types/botanica.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  avatarUrl: text('avatar_url'),
  role: text('role').notNull().default('user'),
  province: text('province').notNull().default('Bangkok'),
  dailyAiQuotaUsed: integer('daily_ai_quota_used').notNull().default(0),
  quotaResetAt: timestamp('quota_reset_at').defaultNow(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const plants = pgTable('plants', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  accessionCode: text('accession_code').notNull(),
  commonNameTh: text('common_name_th').notNull(),
  commonNameEn: text('common_name_en'),
  tradeName: text('trade_name'),
  otherNamesTh: jsonb('other_names_th').$type<string[]>().notNull().default([]),
  marketNames: jsonb('market_names').$type<string[]>().notNull().default([]),
  nurseryNames: jsonb('nursery_names').$type<string[]>().notNull().default([]),
  aliases: jsonb('aliases').$type<string[]>().notNull().default([]),
  synonyms: jsonb('synonyms').$type<string[]>().notNull().default([]),
  searchText: text('search_text'),
  scientificName: text('scientific_name').notNull(),
  familyName: text('family_name').notNull(),
  category: text('category').notNull(),
  difficultyLevel: text('difficulty_level').notNull(),
  lightLevel: text('light_level').notNull(),
  waterNeed: text('water_need').notNull(),
  petSafe: boolean('pet_safe').notNull().default(false),
  isThaiMarket: boolean('is_thai_market').notNull().default(false),
  thaiMarketRank: integer('thai_market_rank').notNull().default(0),
  descriptionTh: text('description_th').notNull(),
  careProfile: jsonb('care_profile').$type<PlantCareProfile>().notNull(),
  toxicityNote: text('toxicity_note'),
  imageUrl: text('image_url'),
  galleryUrls: jsonb('gallery_urls')
    .$type<Array<{ url: string; source: string; attribution?: string }>>()
    .notNull()
    .default([]),
  gbifKey: integer('gbif_key'),
  inatId: integer('inat_id'),
  sourceName: text('source_name').notNull().default('GBIF'),
  sourceUrl: text('source_url').notNull().default(''),
  sourceId: text('source_id').notNull().default(''),
  sourceOrigin: text('source_origin').notNull().default('verified_external'),
  aiEnrichedAt: timestamp('ai_enriched_at'),
  isFeatured: boolean('is_featured').notNull().default(false),
  isPublished: boolean('is_published').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow(),
});

export const plantIssues = pgTable('plant_issues', {
  id: serial('id').primaryKey(),
  plantId: integer('plant_id').references(() => plants.id, { onDelete: 'cascade' }),
  issueNameTh: text('issue_name_th').notNull(),
  category: text('category').notNull(),
  symptoms: jsonb('symptoms').$type<string[]>().notNull().default([]),
  treatmentSteps: jsonb('treatment_steps').$type<string[]>().notNull().default([]),
});

export const userGardens = pgTable('user_gardens', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  plantId: integer('plant_id').references(() => plants.id, { onDelete: 'set null' }),
  customPlantName: text('custom_plant_name'),
  nickname: text('nickname').notNull(),
  placement: text('placement').notNull().default('indirect'),
  potSizeInch: integer('pot_size_inch').notNull().default(6),
  wateringIntervalDays: integer('watering_interval_days').notNull().default(3),
  fertilizingIntervalDays: integer('fertilizing_interval_days').notNull().default(30),
  nextWateringAt: text('next_watering_at').notNull(),
  nextFertilizingAt: text('next_fertilizing_at').notNull(),
  coverImageUrl: text('cover_image_url'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const careLogs = pgTable('care_logs', {
  id: serial('id').primaryKey(),
  gardenItemId: integer('garden_item_id')
    .references(() => userGardens.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  actionType: text('action_type').notNull(),
  note: text('note'),
  loggedAt: timestamp('logged_at').defaultNow(),
});

export const aiScanHistories = pgTable('ai_scan_histories', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  scanMode: text('scan_mode').notNull(),
  matchedPlantId: integer('matched_plant_id').references(() => plants.id, { onDelete: 'set null' }),
  predictedCommonTh: text('predicted_common_th'),
  predictedScientific: text('predicted_scientific'),
  confidenceScore: real('confidence_score'),
  aiResult: jsonb('ai_result').$type<Record<string, unknown>>().notNull(),
  userFeedback: text('user_feedback'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const aiChatSessions = pgTable('ai_chat_sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  gardenItemId: integer('garden_item_id').references(() => userGardens.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const aiChatMessages = pgTable('ai_chat_messages', {
  id: serial('id').primaryKey(),
  sessionId: integer('session_id')
    .references(() => aiChatSessions.id, { onDelete: 'cascade' })
    .notNull(),
  role: text('role').notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const speciesCache = pgTable('species_cache', {
  id: serial('id').primaryKey(),
  scientificName: text('scientific_name').notNull().unique(),
  displayScientificName: text('display_scientific_name'),
  familyName: text('family_name'),
  thaiName: text('thai_name').notNull(),
  commonNameEn: text('common_name_en'),
  summaryTh: text('summary_th'),
  careGuide: jsonb('care_guide').$type<ScanCareGuide>().notNull(),
  diseases: jsonb('diseases').$type<ScanCommonDisease[]>().notNull().default([]),
  fertilizer: text('fertilizer').notNull(),
  imageUrls: jsonb('image_urls').$type<string[]>().notNull().default([]),
  source: text('source').notNull().default('plantnet'),
  sourceName: text('source_name').notNull().default('PlantNet'),
  sourceUrl: text('source_url').notNull().default(''),
  sourceId: text('source_id').notNull().default(''),
  hitCount: integer('hit_count').notNull().default(1),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const thaiMarketIndex = pgTable('thai_market_index', {
  id: serial('id').primaryKey(),
  plantId: integer('plant_id')
    .references(() => plants.id, { onDelete: 'cascade' })
    .notNull(),
  scientificName: text('scientific_name').notNull(),
  marketTerm: text('market_term').notNull(),
  normalizedTerm: text('normalized_term').notNull(),
  termType: text('term_type').notNull(),
  marketSegment: text('market_segment').notNull().default('ornamental'),
  priority: integer('priority').notNull().default(100),
  sourceName: text('source_name').notNull().default('GBIF'),
  sourceUrl: text('source_url').notNull().default(''),
  sourceId: text('source_id').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow(),
});

// Drizzle Relations
export const usersRelations = relations(users, ({ many }) => ({
  gardens: many(userGardens),
  careLogs: many(careLogs),
  scanHistories: many(aiScanHistories),
  chatSessions: many(aiChatSessions),
}));

export const plantsRelations = relations(plants, ({ many }) => ({
  issues: many(plantIssues),
  gardens: many(userGardens),
  marketTerms: many(thaiMarketIndex),
}));

export const thaiMarketIndexRelations = relations(thaiMarketIndex, ({ one }) => ({
  plant: one(plants, {
    fields: [thaiMarketIndex.plantId],
    references: [plants.id],
  }),
}));

export const plantIssuesRelations = relations(plantIssues, ({ one }) => ({
  plant: one(plants, {
    fields: [plantIssues.plantId],
    references: [plants.id],
  }),
}));

export const userGardensRelations = relations(userGardens, ({ one, many }) => ({
  user: one(users, {
    fields: [userGardens.userId],
    references: [users.id],
  }),
  plant: one(plants, {
    fields: [userGardens.plantId],
    references: [plants.id],
  }),
  logs: many(careLogs),
}));

export const careLogsRelations = relations(careLogs, ({ one }) => ({
  gardenItem: one(userGardens, {
    fields: [careLogs.gardenItemId],
    references: [userGardens.id],
  }),
  user: one(users, {
    fields: [careLogs.userId],
    references: [users.id],
  }),
}));

export const aiChatSessionsRelations = relations(aiChatSessions, ({ one, many }) => ({
  user: one(users, {
    fields: [aiChatSessions.userId],
    references: [users.id],
  }),
  gardenItem: one(userGardens, {
    fields: [aiChatSessions.gardenItemId],
    references: [userGardens.id],
  }),
  messages: many(aiChatMessages),
}));

export const aiChatMessagesRelations = relations(aiChatMessages, ({ one }) => ({
  session: one(aiChatSessions, {
    fields: [aiChatMessages.sessionId],
    references: [aiChatSessions.id],
  }),
}));
