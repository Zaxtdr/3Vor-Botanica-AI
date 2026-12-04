import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { and, desc, eq, ilike, or } from 'drizzle-orm';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  aiChatMessages,
  aiChatSessions,
  aiScanHistories,
  careLogs,
  plantIssues,
  plants,
  userGardens,
} from './src/db/schema.ts';
import {
  ensurePlantsSeeded,
  findCatalogPlantFallback,
  isTransientDbUnavailableError,
} from './src/db/seed.ts';
import { PUBLIC_RELEASE_CONFIG } from './src/lib/features.ts';
import { streamCareAssistant } from './src/lib/gemini.ts';
import { optionalAuth, requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  getUnifiedTaxonDetail,
  searchUnifiedEncyclopedia,
} from './src/services/encyclopedia.service.ts';
import {
  getRecentUserScans,
  runPlantVisionScan,
} from './src/services/plantScanner.service.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '6mb' }));

// Simple in-memory rate limit tracker for guests on AI endpoints
const guestScanRateMap = new Map<string, { count: number; resetAt: number }>();
const GUEST_DAILY_LIMIT = 25;
const MEMBER_DAILY_LIMIT = 100;

function addDaysIso(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + Math.max(1, days));
  return date.toISOString().slice(0, 10);
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

const TECHNICAL_ERROR_REGEX =
  /(failed query|select\s+|insert\s+|update\s+|delete\s+|order\s+by|group\s+by|from\s+"|where\s+"|pq:|drizzle|syntax\s+error|relation\s+"|column\s+"|econn|etimedout|enotfound|position\s+\d|params:)/i;

function toSafeThaiErrorMessage(error: unknown, fallbackMessage: string): string {
  if (!(error instanceof Error)) return fallbackMessage;
  const msg = error.message.trim();
  if (!msg) return fallbackMessage;
  if (msg === 'FEATURE_COMING_SOON') {
    return 'ฟีเจอร์นี้อยู่ระหว่างการพัฒนาและจะเปิดให้ใช้งานเร็วๆ นี้';
  }
  if (TECHNICAL_ERROR_REGEX.test(msg) || msg.includes('\n') || msg.length > 180) {
    return fallbackMessage;
  }
  return fallbackMessage;
}

// Health check
app.get('/api/v1/health', (_req, res) => {
  res.json({ success: true, data: { status: 'ok' } });
});

// Current authenticated user profile
app.get('/api/v1/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ success: true, data: req.dbUser });
});

// Encyclopedia: List & filter plants
app.get('/api/v1/plants', async (req, res) => {
  try {
    await ensurePlantsSeeded();

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const light = typeof req.query.light === 'string' ? req.query.light.trim() : '';
    const water = typeof req.query.water === 'string' ? req.query.water.trim() : '';
    const difficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim() : '';
    const petSafe = req.query.petSafe === 'true';
    const limit = Math.min(Math.max(Number(req.query.limit) || 60, 1), 120);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const conditions = [eq(plants.isPublished, true)];
    if (category && category !== 'all') {
      conditions.push(eq(plants.category, category));
    }
    if (light && light !== 'all') {
      conditions.push(eq(plants.lightLevel, light));
    }
    if (water && water !== 'all') {
      conditions.push(eq(plants.waterNeed, water));
    }
    if (difficulty && difficulty !== 'all') {
      conditions.push(eq(plants.difficultyLevel, difficulty));
    }
    if (petSafe) {
      conditions.push(eq(plants.petSafe, true));
    }
    if (q) {
      const pattern = `%${q}%`;
      const searchCond = or(
        ilike(plants.searchText, pattern),
        ilike(plants.commonNameTh, pattern),
        ilike(plants.tradeName, pattern),
        ilike(plants.commonNameEn, pattern),
        ilike(plants.scientificName, pattern),
        ilike(plants.familyName, pattern)
      );
      if (searchCond) conditions.push(searchCond);
    }

    const rows = await db
      .select()
      .from(plants)
      .where(and(...conditions))
      .orderBy(desc(plants.isFeatured), plants.id)
      .limit(limit)
      .offset(offset);

    res.json({
      success: true,
      data: rows,
      meta: { total: rows.length, limit, offset },
    });
  } catch (error: unknown) {
    console.error('Failed to fetch plants:', error);
    const message = toSafeThaiErrorMessage(error, 'ไม่สามารถโหลดข้อมูลสารานุกรมได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
    res.status(500).json({ success: false, error: { code: 'DB_ERROR', message } });
  }
});

// Encyclopedia: Plant detail by slug
app.get('/api/v1/plants/:slug', async (req, res) => {
  try {
    await ensurePlantsSeeded();

    const [plant] = await db
      .select()
      .from(plants)
      .where(eq(plants.slug, req.params.slug))
      .limit(1);

    if (!plant) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'ไม่พบข้อมูลพรรณไม้นี้ในสารานุกรม' },
      });
    }

    const issues = await db
      .select()
      .from(plantIssues)
      .where(eq(plantIssues.plantId, plant.id));

    return res.json({
      success: true,
      data: { ...plant, issues },
    });
  } catch (error: unknown) {
    if (isTransientDbUnavailableError(error)) {
      const fallback = findCatalogPlantFallback({ slug: req.params.slug });
      if (fallback) {
        return res.json({ success: true, data: fallback });
      }
    }
    console.error('Failed to fetch plant detail:', error instanceof Error ? error.message : error);
    const message = toSafeThaiErrorMessage(error, 'ไม่สามารถโหลดรายละเอียดพรรณไม้ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
    return res.status(500).json({ success: false, error: { code: 'DB_ERROR', message } });
  }
});

// Unified Plant Encyclopedia (Local Thai Catalog + iNaturalist + GBIF)
app.get('/api/v1/encyclopedia/search', async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
    const light = typeof req.query.light === 'string' ? req.query.light.trim() : 'all';
    const water = typeof req.query.water === 'string' ? req.query.water.trim() : 'all';
    const difficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim() : 'all';
    const petSafe = req.query.petSafe === 'true';
    const thaiMarketOnly = req.query.thaiMarketOnly === 'true';
    const sourceRaw = typeof req.query.source === 'string' ? req.query.source.trim() : 'all';
    const source =
      sourceRaw === 'local' || sourceRaw === 'external' ? sourceRaw : 'all';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 30;
    const offset = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;

    const result = await searchUnifiedEncyclopedia({
      q,
      category,
      light,
      water,
      difficulty,
      petSafe,
      thaiMarketOnly,
      source,
      limit,
      offset,
    });

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    console.error('Unified encyclopedia search failed:', error);
    const message = toSafeThaiErrorMessage(
      error,
      'ขออภัย ระบบค้นหาขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง'
    );
    return res.status(500).json({ success: false, error: { code: 'ENCYCLOPEDIA_ERROR', message } });
  }
});

app.get('/api/v1/encyclopedia/taxon', async (req, res) => {
  try {
    const slug = typeof req.query.slug === 'string' ? req.query.slug.trim() : undefined;
    const scientificName =
      typeof req.query.scientificName === 'string'
        ? req.query.scientificName.trim()
        : undefined;
    const gbifKey =
      typeof req.query.gbifKey === 'string' && /^\d+$/.test(req.query.gbifKey)
        ? Number(req.query.gbifKey)
        : undefined;
    const inatId =
      typeof req.query.inatId === 'string' && /^\d+$/.test(req.query.inatId)
        ? Number(req.query.inatId)
        : undefined;

    if (!slug && !gbifKey && !inatId && !scientificName) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_QUERY', message: 'กรุณาระบุรหัสหรือชื่อวิทยาศาสตร์ของพืช' },
      });
    }

    const detail = await getUnifiedTaxonDetail({
      slug,
      gbifKey,
      inatId,
      scientificName,
    });

    if (!detail) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'ไม่พบรายละเอียดพรรณไม้นี้จากฐานข้อมูล' },
      });
    }

    return res.json({ success: true, data: detail });
  } catch (error: unknown) {
    console.error('Unified taxon detail failed:', error);
    const message = toSafeThaiErrorMessage(
      error,
      'ไม่สามารถโหลดรายละเอียดพรรณไม้ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง'
    );
    return res.status(500).json({ success: false, error: { code: 'ENCYCLOPEDIA_ERROR', message } });
  }
});

// AI Vision: Identify or diagnose plant
const identifySchema = z.object({
  imageBase64: z.string().min(20).max(5_500_000),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  mode: z.enum(['identify', 'diagnose']).default('identify'),
  note: z.string().max(400).optional(),
});

app.post('/api/v1/ai/identify', optionalAuth, async (req: AuthRequest, res) => {
  if (!PUBLIC_RELEASE_CONFIG.aiScannerEnabled) {
    return res.status(200).json({
      success: true,
      data: {
        comingSoon: true,
        message: 'ฟีเจอร์สแกนและวิเคราะห์พันธุ์ไม้ด้วย AI อยู่ระหว่างการพัฒนาและจะเปิดให้ใช้งานเร็วๆ นี้',
      },
    });
  }

  const parsed = identifySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_INPUT', message: 'รูปแบบภาพหรือข้อมูลที่ส่งมาไม่ถูกต้อง' },
    });
  }

  // Rate limit check
  if (!req.dbUser) {
    const ipKey = req.ip || 'unknown';
    const now = Date.now();
    const record = guestScanRateMap.get(ipKey);
    if (!record || record.resetAt < now) {
      guestScanRateMap.set(ipKey, { count: 1, resetAt: now + 24 * 60 * 60 * 1000 });
    } else if (record.count >= GUEST_DAILY_LIMIT) {
      return res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: `ผู้ใช้งานทั่วไปสแกนได้สูงสุด ${GUEST_DAILY_LIMIT} ครั้งต่อวัน กรุณาเข้าสู่ระบบเพื่อเพิ่มโควตา`,
        },
      });
    } else {
      record.count += 1;
    }
  } else {
    const today = getTodayIso();
    const lastReset = req.dbUser.id; // quota tracked via daily count if needed
    void lastReset;
    void today;
    void MEMBER_DAILY_LIMIT;
  }

  try {
    const result = await runPlantVisionScan({
      imageBase64: parsed.data.imageBase64,
      mimeType: parsed.data.mimeType,
      mode: parsed.data.mode,
      note: parsed.data.note,
      userId: req.dbUser?.id ?? null,
    });

    return res.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    console.error('AI identify error:', error);
    const rawMsg = error instanceof Error ? error.message : '';
    const isMissingKey = rawMsg.includes('GEMINI_API_KEY');
    const message = toSafeThaiErrorMessage(
      error,
      'การวิเคราะห์ภาพขัดข้องชั่วคราว กรุณาลองใหม่อีกครั้ง'
    );
    return res.status(isMissingKey ? 503 : 500).json({
      success: false,
      error: { code: 'AI_ERROR', message },
    });
  }
});

// AI Scan History for signed-in user
app.get('/api/v1/ai/scans', requireAuth, async (req: AuthRequest, res) => {
  if (!PUBLIC_RELEASE_CONFIG.aiScannerEnabled) {
    return res.json({ success: true, data: [] });
  }
  try {
    const scans = await getRecentUserScans(req.dbUser!.id, 8);
    return res.json({ success: true, data: scans });
  } catch (error) {
    console.error('Failed to fetch scan history:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถโหลดประวัติการสแกนได้' },
    });
  }
});

// AI Scan Feedback
const feedbackSchema = z.object({
  feedback: z.enum(['accurate', 'inaccurate']),
});

app.post('/api/v1/ai/scans/:id/feedback', async (req, res) => {
  if (!PUBLIC_RELEASE_CONFIG.aiScannerEnabled) {
    return res.json({
      success: true,
      data: {
        comingSoon: true,
        message: 'ฟีเจอร์สแกนต้นไม้อยู่ระหว่างการพัฒนาและจะเปิดให้ใช้งานเร็วๆ นี้',
      },
    });
  }
  const scanId = Number(req.params.id);
  const parsed = feedbackSchema.safeParse(req.body);
  if (!Number.isInteger(scanId) || !parsed.success) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_INPUT', message: 'ข้อมูล feedback ไม่ถูกต้อง' },
    });
  }

  try {
    const [updated] = await db
      .update(aiScanHistories)
      .set({ userFeedback: parsed.data.feedback })
      .where(eq(aiScanHistories.id, scanId))
      .returning();

    if (!updated) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'ไม่พบประวัติการสแกน' },
      });
    }

    return res.json({ success: true, data: updated });
  } catch (error) {
    console.error('Feedback error:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถบันทึก feedback ได้' },
    });
  }
});

// My Garden: List user's plants with joined plant data and recent logs
app.get('/api/v1/garden', requireAuth, async (req: AuthRequest, res) => {
  try {
    const items = await db
      .select()
      .from(userGardens)
      .where(eq(userGardens.userId, req.dbUser!.id))
      .orderBy(userGardens.nextWateringAt, desc(userGardens.createdAt));

    const enriched = await Promise.all(
      items.map(async (item) => {
        const [plant] = item.plantId
          ? await db.select().from(plants).where(eq(plants.id, item.plantId)).limit(1)
          : [null];
        const logs = await db
          .select()
          .from(careLogs)
          .where(eq(careLogs.gardenItemId, item.id))
          .orderBy(desc(careLogs.loggedAt))
          .limit(5);
        return { ...item, plant, recentLogs: logs };
      })
    );

    return res.json({ success: true, data: enriched });
  } catch (error) {
    console.error('Garden fetch failed:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถโหลดข้อมูลสวนของคุณได้' },
    });
  }
});

const createGardenSchema = z.object({
  plantId: z.number().int().positive().nullable().optional(),
  customPlantName: z.string().max(150).nullable().optional(),
  nickname: z.string().min(1).max(100),
  placement: z.enum(['indoor', 'balcony', 'shaded_outdoor', 'full_outdoor']).default('indoor'),
  potSizeInch: z.number().int().min(2).max(48).default(6),
  wateringIntervalDays: z.number().int().min(1).max(60).optional(),
  fertilizingIntervalDays: z.number().int().min(7).max(180).optional(),
});

app.post('/api/v1/garden', requireAuth, async (req: AuthRequest, res) => {
  const parsed = createGardenSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_INPUT', message: 'กรุณากรอกข้อมูลต้นไม้ให้ครบถ้วน' },
    });
  }

  try {
    let linkedPlant = null;
    if (parsed.data.plantId) {
      const [found] = await db
        .select()
        .from(plants)
        .where(eq(plants.id, parsed.data.plantId))
        .limit(1);
      linkedPlant = found ?? null;
    }

    const wateringDays =
      parsed.data.wateringIntervalDays ??
      linkedPlant?.careProfile.wateringDaysMin ??
      3;
    const fertilizingDays =
      parsed.data.fertilizingIntervalDays ??
      linkedPlant?.careProfile.fertilizerDays ??
      30;

    const [created] = await db
      .insert(userGardens)
      .values({
        userId: req.dbUser!.id,
        plantId: linkedPlant?.id ?? null,
        customPlantName: parsed.data.customPlantName || null,
        nickname: parsed.data.nickname,
        placement: parsed.data.placement,
        potSizeInch: parsed.data.potSizeInch,
        wateringIntervalDays: wateringDays,
        fertilizingIntervalDays: fertilizingDays,
        nextWateringAt: addDaysIso(wateringDays),
        nextFertilizingAt: addDaysIso(fertilizingDays),
        coverImageUrl: linkedPlant?.imageUrl ?? null,
      })
      .returning();

    return res.status(201).json({
      success: true,
      data: { ...created, plant: linkedPlant, recentLogs: [] },
    });
  } catch (error) {
    console.error('Create garden item failed:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถเพิ่มต้นไม้เข้าสวนได้' },
    });
  }
});

app.delete('/api/v1/garden/:id', requireAuth, async (req: AuthRequest, res) => {
  const gardenId = Number(req.params.id);
  if (!Number.isInteger(gardenId)) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_ID', message: 'รหัสต้นไม้ไม่ถูกต้อง' },
    });
  }

  try {
    const [deleted] = await db
      .delete(userGardens)
      .where(and(eq(userGardens.id, gardenId), eq(userGardens.userId, req.dbUser!.id)))
      .returning();

    if (!deleted) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'ไม่พบต้นไม้นี้ในสวนของคุณ' },
      });
    }

    return res.json({ success: true, data: deleted });
  } catch (error) {
    console.error('Delete garden item failed:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถลบต้นไม้ได้' },
    });
  }
});

// Log care action and update next schedule
const logCareSchema = z.object({
  actionType: z.enum(['water', 'fertilize', 'repot', 'prune', 'treat_pest', 'photo_update']),
  note: z.string().max(400).optional(),
});

app.post('/api/v1/garden/:id/logs', requireAuth, async (req: AuthRequest, res) => {
  const gardenId = Number(req.params.id);
  const parsed = logCareSchema.safeParse(req.body);
  if (!Number.isInteger(gardenId) || !parsed.success) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_INPUT', message: 'ข้อมูลบันทึกการดูแลไม่ถูกต้อง' },
    });
  }

  try {
    const [gardenItem] = await db
      .select()
      .from(userGardens)
      .where(and(eq(userGardens.id, gardenId), eq(userGardens.userId, req.dbUser!.id)))
      .limit(1);

    if (!gardenItem) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'ไม่พบต้นไม้นี้ในสวนของคุณ' },
      });
    }

    const [createdLog] = await db
      .insert(careLogs)
      .values({
        gardenItemId: gardenId,
        userId: req.dbUser!.id,
        actionType: parsed.data.actionType,
        note: parsed.data.note || null,
      })
      .returning();

    const updatePayload: Partial<typeof userGardens.$inferInsert> = {};
    if (parsed.data.actionType === 'water') {
      updatePayload.nextWateringAt = addDaysIso(gardenItem.wateringIntervalDays);
    }
    if (parsed.data.actionType === 'fertilize') {
      updatePayload.nextFertilizingAt = addDaysIso(gardenItem.fertilizingIntervalDays);
    }

    let updatedGarden = gardenItem;
    if (Object.keys(updatePayload).length > 0) {
      const [u] = await db
        .update(userGardens)
        .set(updatePayload)
        .where(eq(userGardens.id, gardenId))
        .returning();
      updatedGarden = u;
    }

    return res.status(201).json({
      success: true,
      data: { log: createdLog, gardenItem: updatedGarden },
    });
  } catch (error) {
    console.error('Care log failed:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถบันทึกการดูแลได้' },
    });
  }
});

// AI Chat Sessions
app.get('/api/v1/ai/chats', requireAuth, async (req: AuthRequest, res) => {
  if (!PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled) {
    return res.json({ success: true, data: [] });
  }
  try {
    const sessions = await db
      .select()
      .from(aiChatSessions)
      .where(eq(aiChatSessions.userId, req.dbUser!.id))
      .orderBy(desc(aiChatSessions.updatedAt));

    return res.json({ success: true, data: sessions });
  } catch (error) {
    console.error('Fetch chat sessions failed:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถโหลดประวัติการสนทนาได้' },
    });
  }
});

const createChatSchema = z.object({
  gardenItemId: z.number().int().positive().nullable().optional(),
  title: z.string().min(1).max(120).optional(),
});

app.post('/api/v1/ai/chats', requireAuth, async (req: AuthRequest, res) => {
  if (!PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled) {
    return res.json({
      success: true,
      data: {
        comingSoon: true,
        message: 'ฟีเจอร์หมอต้นไม้และผู้ช่วยดูแล AI อยู่ระหว่างการพัฒนาและจะเปิดให้ใช้งานเร็วๆ นี้',
      },
    });
  }
  const parsed = createChatSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_INPUT', message: 'ข้อมูลห้องสนทนาไม่ถูกต้อง' },
    });
  }

  try {
    let title = parsed.data.title || 'ปรึกษาการดูแลต้นไม้';
    let validGardenId: number | null = null;

    if (parsed.data.gardenItemId) {
      const [gardenItem] = await db
        .select()
        .from(userGardens)
        .where(
          and(
            eq(userGardens.id, parsed.data.gardenItemId),
            eq(userGardens.userId, req.dbUser!.id)
          )
        )
        .limit(1);
      if (gardenItem) {
        validGardenId = gardenItem.id;
        title = `ดูแล: ${gardenItem.nickname}`;
      }
    }

    const [created] = await db
      .insert(aiChatSessions)
      .values({
        userId: req.dbUser!.id,
        gardenItemId: validGardenId,
        title,
      })
      .returning();

    return res.status(201).json({ success: true, data: created });
  } catch (error) {
    console.error('Create chat session failed:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถสร้างห้องสนทนาได้' },
    });
  }
});

app.get('/api/v1/ai/chats/:sessionId/messages', requireAuth, async (req: AuthRequest, res) => {
  if (!PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled) {
    return res.json({ success: true, data: [] });
  }
  const sessionId = Number(req.params.sessionId);
  if (!Number.isInteger(sessionId)) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_ID', message: 'รหัสห้องสนทนาไม่ถูกต้อง' },
    });
  }

  try {
    const [session] = await db
      .select()
      .from(aiChatSessions)
      .where(and(eq(aiChatSessions.id, sessionId), eq(aiChatSessions.userId, req.dbUser!.id)))
      .limit(1);

    if (!session) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'ไม่พบห้องสนทนานี้' },
      });
    }

    const messages = await db
      .select()
      .from(aiChatMessages)
      .where(eq(aiChatMessages.sessionId, sessionId))
      .orderBy(aiChatMessages.createdAt);

    return res.json({ success: true, data: messages });
  } catch (error) {
    console.error('Fetch chat messages failed:', error);
    return res.status(500).json({
      success: false,
      error: { code: 'DB_ERROR', message: 'ไม่สามารถโหลดข้อความได้' },
    });
  }
});

const sendMessageSchema = z.object({
  content: z.string().min(1).max(2000),
});

app.post('/api/v1/ai/chats/:sessionId/messages', requireAuth, async (req: AuthRequest, res) => {
  if (!PUBLIC_RELEASE_CONFIG.aiPlantDoctorEnabled) {
    return res.json({
      success: true,
      data: {
        comingSoon: true,
        message: 'ฟีเจอร์หมอต้นไม้และผู้ช่วยดูแล AI อยู่ระหว่างการพัฒนาและจะเปิดให้ใช้งานเร็วๆ นี้',
      },
    });
  }
  const sessionId = Number(req.params.sessionId);
  const parsed = sendMessageSchema.safeParse(req.body);
  if (!Number.isInteger(sessionId) || !parsed.success) {
    return res.status(400).json({
      success: false,
      error: { code: 'INVALID_INPUT', message: 'กรุณาพิมพ์ข้อความก่อนส่ง' },
    });
  }

  try {
    const [session] = await db
      .select()
      .from(aiChatSessions)
      .where(and(eq(aiChatSessions.id, sessionId), eq(aiChatSessions.userId, req.dbUser!.id)))
      .limit(1);

    if (!session) {
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'ไม่พบห้องสนทนานี้' },
      });
    }

    // Build plant context if linked to user garden item
    let plantContext = '';
    if (session.gardenItemId) {
      const [gardenItem] = await db
        .select()
        .from(userGardens)
        .where(eq(userGardens.id, session.gardenItemId))
        .limit(1);
      if (gardenItem) {
        const [plant] = gardenItem.plantId
          ? await db.select().from(plants).where(eq(plants.id, gardenItem.plantId)).limit(1)
          : [null];
        const logs = await db
          .select()
          .from(careLogs)
          .where(eq(careLogs.gardenItemId, gardenItem.id))
          .orderBy(desc(careLogs.loggedAt))
          .limit(3);

        plantContext = [
          `ชื่อเล่นต้นไม้: ${gardenItem.nickname}`,
          `ชนิดพืช: ${plant ? `${plant.commonNameTh} (${plant.scientificName})` : gardenItem.customPlantName || 'ไม่ระบุ'}`,
          `ตำแหน่งที่วาง: ${gardenItem.placement}`,
          `ขนาดกระถาง: ${gardenItem.potSizeInch} นิ้ว`,
          `รอบรดน้ำที่ตั้งไว้: ทุก ${gardenItem.wateringIntervalDays} วัน (กำหนดครั้งถัดไป: ${gardenItem.nextWateringAt})`,
          logs.length > 0
            ? `ประวัติการดูแลล่าสุด: ${logs.map((l) => `${l.actionType} (${l.note || 'ไม่มีบันทึก'})`).join(', ')}`
            : 'ยังไม่มีประวัติการดูแล',
        ].join('\n');
      }
    }

    const previousMessages = await db
      .select()
      .from(aiChatMessages)
      .where(eq(aiChatMessages.sessionId, sessionId))
      .orderBy(aiChatMessages.createdAt);

    await db.insert(aiChatMessages).values({
      sessionId,
      role: 'user',
      content: parsed.data.content,
    });

    // Stream SSE response
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const stream = await streamCareAssistant({
      plantContext,
      history: previousMessages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: m.content,
      })),
      userMessage: parsed.data.content,
    });

    let fullAssistantText = '';
    for await (const chunk of stream) {
      const textChunk = chunk.text ?? '';
      if (textChunk) {
        fullAssistantText += textChunk;
        res.write(`data: ${JSON.stringify({ type: 'chunk', text: textChunk })}\n\n`);
      }
    }

    if (fullAssistantText.trim()) {
      await db.insert(aiChatMessages).values({
        sessionId,
        role: 'assistant',
        content: fullAssistantText,
      });
      await db
        .update(aiChatSessions)
        .set({ updatedAt: new Date() })
        .where(eq(aiChatSessions.id, sessionId));
    }

    res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
    res.end();
    return;
  } catch (error: unknown) {
    console.error('AI chat stream error:', error);
    const message = toSafeThaiErrorMessage(
      error,
      'ไม่สามารถเชื่อมต่อผู้ช่วยดูแลต้นไม้ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง'
    );
    if (!res.headersSent) {
      return res.status(500).json({ success: false, error: { code: 'AI_ERROR', message } });
    }
    res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
    res.end();
    return;
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`3Vor Botanica AI server listening on http://localhost:${PORT}`);
  });
}

startServer();
