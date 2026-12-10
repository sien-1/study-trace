import {
  addDays,
  dateFromKey,
  dateTileParts,
  dateWithOffset,
  displayToday,
  esc,
  formatBytes,
  formatDate,
  formatShortDate,
  localDateKey,
  minutesToTime,
  relativeDate,
  timeToMinutes,
  uid,
  weekdayNumber
} from "./src/core/utils.js";
import { hydrateStaticIcons, icon } from "./src/core/icons.js";
import {
  clearFileStore,
  deleteFileBlob,
  getFileBlob,
  putFileBlob
} from "./src/core/files.js";
import {
  createNextGrammarReview,
  createReviewFromCompletion,
  grammarReviewIsDue,
  skipGrammarReview
} from "./src/domain/grammar-review.js";
(() => {
  "use strict";

  const STORAGE_KEY = "xueji-study-trace-v1";
  const XP_PER_LEVEL = 400;
  const DATA_VERSION = window.XUEJI_CATALOG?.dataVersion || 1;
  const MAX_FILE_BYTES = 50 * 1024 * 1024;
  const ALLOWED_EXTENSIONS = new Set([
    "pdf",
    "doc",
    "docx",
    "ppt",
    "pptx",
    "xls",
    "xlsx",
    "md",
    "txt",
    "jpg",
    "jpeg",
    "png"
  ]);

  const STATUS_META = {
    new: { label: "未开始", value: 0 },
    learning: { label: "学习中", value: 34 },
    understood: { label: "已理解", value: 68 },
    mastered: { label: "已掌握", value: 100 }
  };

  const GRAMMAR_STATUS_META = {
    unseen: { label: "未开始", value: 0 },
    recognized: { label: "能识别", value: 34 },
    distinguished: { label: "能辨析", value: 68 },
    productive: { label: "能产出", value: 100 }
  };

  const GRAMMAR_LEVEL_SCOPE_META = {
    review: { label: "回顾", className: "review" },
    active: { label: "当前", className: "active" },
    locked: { label: "后续", className: "locked" }
  };

  const LANGUAGE_PRACTICE_SKILLS = {
    english: ["听力", "阅读", "语法", "写作", "翻译"],
    japanese: ["文字词汇", "语法", "读解", "听解"]
  };

  const LANGUAGE_TRIAL_DAYS = 7;

  const LEVEL_NAMES = [
    "刚发芽",
    "初识节奏",
    "稳定生长",
    "渐入佳境",
    "枝叶舒展",
    "自成一林"
  ];

  const PLANT_STAGE_NAMES = [
    "种子萌芽",
    "初生枝叶",
    "稳定生长",
    "枝叶舒展",
    "花苞出现",
    "自成花木"
  ];

  const app = {
    state: null,
    view: "today",
    focusId: null,
    taskTab: "today",
    subjectFilter: "all",
    recordTab: "learning",
    recordFilter: "all",
    recordQuery: "",
    journalQuery: "",
    journalTag: "all",
    grammarLevel: "N5",
    grammarStatus: "all",
    grammarQuery: "",
    grammarLimit: 80,
    calendarMonth: localDateKey().slice(0, 7),
    selectedCalendarDate: localDateKey(),
    activeModal: null,
    activeFileUrl: null,
    installPrompt: null
  };

  const viewRoot = document.getElementById("view-root");
  const pageTitle = document.getElementById("page-title");
  const topDate = document.getElementById("top-date");
  const sidebarLevel = document.getElementById("sidebar-level");
  const modalLayer = document.getElementById("modal-layer");
  const modalEyebrow = document.getElementById("modal-eyebrow");
  const modalTitle = document.getElementById("modal-title");
  const modalBody = document.getElementById("modal-body");
  const toastRegion = document.getElementById("toast-region");

  function matchOwnerFromText(text) {
    const ownerRules = [
      { pattern: /(有机化学|有机)/, type: "subject", id: "organic" },
      { pattern: /(物理化学|物化)/, type: "subject", id: "physical" },
      { pattern: /(系统解剖学|解剖学|系解)/, type: "subject", id: "anatomy" },
      { pattern: /(概率论与数理统计|概率统计|概统|概率)/, type: "subject", id: "probability" },
      { pattern: /(马克思主义|马原)/, type: "subject", id: "marxism" },
      { pattern: /(习近平新时代中国特色社会主义思想|习概|新时代)/, type: "subject", id: "xi-thought" },
      { pattern: /(英语|六级|CET)/i, type: "subject", id: "english" },
      { pattern: /(日语|N3|JLPT)/i, type: "subject", id: "japanese" },
      { pattern: /(大创)/, type: "project", id: "dachuang" },
      { pattern: /(商学院竞赛|商赛|竞赛)/, type: "project", id: "business" }
    ];
    return ownerRules.find((rule) => rule.pattern.test(text)) || {
      type: "subject",
      id: "general"
    };
  }

  function parseChineseNumber(value) {
    const text = String(value || "").trim();
    if (/^\d+$/.test(text)) return Number(text);
    const digits = {
      零: 0,
      一: 1,
      二: 2,
      两: 2,
      三: 3,
      四: 4,
      五: 5,
      六: 6,
      七: 7,
      八: 8,
      九: 9
    };
    if (text === "十") return 10;
    if (text.includes("十")) {
      const [tens, ones] = text.split("十");
      return (digits[tens] || 1) * 10 + (ones ? digits[ones] || 0 : 0);
    }
    return digits[text] ?? Number.NaN;
  }

  function parseQuickTask(text, defaultDate = localDateKey()) {
    const original = String(text || "").trim();
    let working = original;
    const consumed = [];
    const consume = (regex) => {
      const match = working.match(regex);
      if (match?.[0]) {
        consumed.push(match[0]);
        working = working.replace(match[0], " ");
      }
      return match;
    };

    let recurrenceType = null;
    let recurrenceWeekday = null;
    const recurrenceDaily = consume(/每(?:天|日)/);
    if (recurrenceDaily) recurrenceType = "daily";
    const recurrenceWeekly = consume(/每(?:周|星期|礼拜)([一二三四五六日天])/);
    if (recurrenceWeekly) {
      recurrenceType = "weekly";
      recurrenceWeekday = "一二三四五六日".indexOf(recurrenceWeekly[1]) + 1;
      if (recurrenceWeekday < 1) recurrenceWeekday = 7;
    }

    const baseDate = dateFromKey(defaultDate) || new Date();
    let parsedDate = new Date(baseDate);
    let dateFound = false;
    const explicitDate = consume(/(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})[日号]?/);
    if (explicitDate) {
      parsedDate = new Date(
        Number(explicitDate[1]),
        Number(explicitDate[2]) - 1,
        Number(explicitDate[3]),
        12,
        0,
        0
      );
      dateFound = true;
    } else {
      const monthDay = consume(/(\d{1,2})月(\d{1,2})[日号]?/);
      if (monthDay) {
        parsedDate = new Date(
          baseDate.getFullYear(),
          Number(monthDay[1]) - 1,
          Number(monthDay[2]),
          12,
          0,
          0
        );
        if (parsedDate < dateFromKey(defaultDate)) {
          parsedDate.setFullYear(parsedDate.getFullYear() + 1);
        }
        dateFound = true;
      }
    }

    if (!dateFound) {
      const relative = consume(/(大后天|后天|明天|今天)/);
      if (relative) {
        const offsets = { 今天: 0, 明天: 1, 后天: 2, 大后天: 3 };
        parsedDate = addDays(offsets[relative[0]], baseDate);
        dateFound = true;
      }
    }

    if (!dateFound) {
      const nextWeek = consume(/下周([一二三四五六日天])/);
      const thisWeek = nextWeek ? null : consume(/(?:本周|这周|周|星期|礼拜)([一二三四五六日天])/);
      const weekdayMatch = nextWeek || thisWeek;
      if (weekdayMatch) {
        const targetWeekday =
          weekdayMatch[1] === "日" || weekdayMatch[1] === "天"
            ? 7
            : "一二三四五六".indexOf(weekdayMatch[1]) + 1;
        const monday = addDays(-(weekdayNumber(baseDate) - 1), baseDate);
        parsedDate = addDays((nextWeek ? 7 : 0) + targetWeekday - 1, monday);
        if (!nextWeek && localDateKey(parsedDate) < localDateKey(baseDate)) {
          parsedDate = addDays(7, parsedDate);
        }
        dateFound = true;
      }
    }

    if (!dateFound && recurrenceWeekday) {
      const monday = addDays(-(weekdayNumber(baseDate) - 1), baseDate);
      parsedDate = addDays(recurrenceWeekday - 1, monday);
      if (localDateKey(parsedDate) < localDateKey(baseDate)) {
        parsedDate = addDays(7, parsedDate);
      }
      dateFound = true;
    }

    const dateKey = localDateKey(parsedDate);
    const timeMatch = consume(
      /(凌晨|早上|上午|中午|下午|傍晚|晚上)?\s*([零一二两三四五六七八九十\d]{1,3})(?::(\d{1,2})|点(半|([零一二两三四五六七八九十\d]{1,3})分?)?)/
    );
    let startTime = null;
    if (timeMatch) {
      let hour = parseChineseNumber(timeMatch[2]);
      const minute = timeMatch[3]
        ? Number(timeMatch[3])
        : timeMatch[4] === "半"
          ? 30
          : parseChineseNumber(timeMatch[5] || "0");
      const period = timeMatch[1] || "";
      if ((period === "下午" || period === "傍晚" || period === "晚上") && hour < 12) {
        hour += 12;
      } else if (period === "中午" && hour < 11) {
        hour += 12;
      }
      startTime = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    }

    let minutes = null;
    const minuteMatch = consume(/(\d+)\s*分钟/);
    if (minuteMatch) minutes = Number(minuteMatch[1]);
    if (!minutes) {
      const hourMatch = consume(/(\d+(?:\.\d+)?)\s*(?:个)?小时/);
      if (hourMatch) minutes = Math.round(Number(hourMatch[1]) * 60);
    }
    if (!minutes && consume(/半小时/)) minutes = 30;

    const owner = matchOwnerFromText(original);
    const ownerEntity =
      owner.type === "subject" ? subjectById(owner.id) : projectById(owner.id);
    if (!minutes) {
      minutes = owner.id === "english" || owner.id === "japanese" ? 20 : 40;
    }
    const endTime = startTime ? minutesToTime(timeToMinutes(startTime) + minutes) : null;
    const isDeadline = /(截止|提交|交|ddl|due)/i.test(original);
    let title = working
      .replace(/^(提醒我|帮我|请|在)/, " ")
      .replace(/(截止提交|截止|提交|到期)/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[，,。.\s]+|[，,。.\s]+$/g, "");
    if (!title) title = `${ownerEntity?.name || "日常事务"}学习任务`;

    let lane = isDeadline
      ? "baseline"
      : ["english", "japanese"].includes(owner.id)
        ? "baseline"
        : /(加餐|额外|强化|练习)/.test(original)
          ? "stretch"
          : "progress";

    return {
      original,
      title,
      ownerType: owner.type,
      ownerId: owner.id,
      dateKey,
      startTime,
      endTime,
      minutes,
      isDeadline,
      lane,
      recurrenceType,
      recurrenceWeekday,
      parsedDateFound: dateFound
    };
  }

  function extractJournalTags(text) {
    return [...new Set(
      [...String(text).matchAll(/#([^\s#，,。！!？?]+)/g)].map((match) => match[1])
    )];
  }

  function journalTitleFromBody(body) {
    const clean = String(body || "")
      .replace(/#[^\s#，,。！!？?]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const firstSentence = clean.split(/[。！？!?\n]/)[0].trim();
    return (firstSentence || clean || "今日记录").slice(0, 42);
  }

  function journalEntriesForDate(dateKey) {
    return app.state.journalEntries
      .filter(
        (entry) =>
          entry.eventDate === dateKey ||
          (!entry.eventDate && entry.createdAt.slice(0, 10) === dateKey)
      )
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  }

  function parseJournalText(text, defaultDate = localDateKey(), forcedType = "auto") {
    const body = String(text || "").trim();
    const tags = extractJournalTags(body);
    const activityPattern = /(参加|去了|听了|开会|讲座|活动|志愿|竞赛|社团|参观|会议|见面|聚会|运动|比赛)/;
    const plannedPattern = /(明天|后天|下周|将|准备参加|计划)/;
    const parsedTask = parseQuickTask(body, defaultDate);
    const isActivity =
      forcedType === "activity" ||
      (forcedType === "auto" && activityPattern.test(body));
    const isFutureActivity =
      isActivity &&
      (forcedType === "activity" ||
        parsedTask.dateKey > localDateKey() ||
        plannedPattern.test(body));
    return {
      body,
      tags,
      title: journalTitleFromBody(body),
      kind: isActivity ? "activity" : "diary",
      eventDate: isActivity ? parsedTask.dateKey : null,
      startTime: isActivity ? parsedTask.startTime : null,
      endTime: isActivity ? parsedTask.endTime : null,
      status: isFutureActivity ? "planned" : "completed",
      xpCategory: xpCategoryFromTags(tags)
    };
  }

  function levelInfo() {
    const xp = Math.max(0, Number(app.state?.xp) || 0);
    const levelIndex = Math.floor(xp / XP_PER_LEVEL);
    return {
      level: levelIndex + 1,
      name: LEVEL_NAMES[Math.min(levelIndex, LEVEL_NAMES.length - 1)],
      current: xp % XP_PER_LEVEL,
      next: XP_PER_LEVEL,
      percent: Math.round(((xp % XP_PER_LEVEL) / XP_PER_LEVEL) * 100),
      total: xp
    };
  }

  function calculateOverallXp(state = app.state) {
    const categories = state?.xpCategories || {};
    const weights = state?.xpWeights || DEFAULT_XP_WEIGHTS;
    return Math.round(
      Object.entries(categories).reduce(
        (sum, [category, value]) =>
          sum + Number(value || 0) * Number(weights[category] ?? 1),
        0
      )
    );
  }

  function awardXp(category, amount) {
    if (!category || !Number(amount)) return;
    app.state.xpCategories ||= {};
    app.state.xpCategories[category] =
      Number(app.state.xpCategories[category] || 0) + Number(amount);
    app.state.xp = calculateOverallXp();
  }

  function projectXpCategory(projectId) {
    if (projectId === "business") return "competition";
    if (projectId === "dachuang") return "research";
    return "research";
  }

  function xpCategoryFromTags(tags = []) {
    const priority = [
      "research",
      "competition",
      "volunteer",
      "interpersonal",
      "academic",
      "daily"
    ];
    const found = tags
      .map((tag) => TAG_CATEGORY_MAP[String(tag).replace(/^#/, "")])
      .filter(Boolean);
    return priority.find((category) => found.includes(category)) || null;
  }

  function makeSubject({
    id,
    name,
    subtitle,
    category,
    color,
    soft,
    iconName,
    description,
    examDate = null,
    examWindowStart = null,
    examWindowEnd = null,
    examWeight = null,
    routines = [],
    knowledgePoints = []
  }) {
    return {
      id,
      name,
      subtitle,
      category,
      color,
      soft,
      icon: iconName,
      description,
      examDate,
      examWindowStart,
      examWindowEnd,
      examWeight,
      routines,
      knowledgePoints
    };
  }

  function makeKp(chapter, title, status = "new", estimatedMinutes = 40) {
    return {
      id: uid("kp"),
      chapter,
      title,
      status,
      estimatedMinutes,
      updatedAt: new Date().toISOString()
    };
  }

  function makeMilestone({
    title,
    deliverable = "",
    dueDate = dateWithOffset(7),
    status = "todo",
    completedAt = null,
    fileIds = []
  }) {
    return {
      id: uid("milestone"),
      title,
      deliverable,
      dueDate,
      status,
      completedAt,
      fileIds,
      createdAt: new Date().toISOString()
    };
  }

  function makeTask({
    title,
    ownerType,
    ownerId,
    status = "inbox",
    dueDate = dateWithOffset(1),
    plannedDate = null,
    completedAt = null,
    routineId = null,
    routineDate = null,
    estimatedMinutes = 45,
    plannerReason = null,
    sourceType = null,
    sourceId = null,
    knowledgeChecklist = [],
    completionEvidence = null,
    lane = null,
    scheduledDate = null,
    startTime = null,
    endTime = null,
    recurrence = null,
    recurrenceGroup = null
  }) {
    return {
      id: uid("task"),
      title,
      ownerType,
      ownerId,
      status,
      dueDate,
      plannedDate,
      completedAt,
      routineId,
      routineDate,
      estimatedMinutes,
      plannerReason,
      sourceType,
      sourceId,
      knowledgeChecklist,
      completionEvidence,
      lane,
      scheduledDate,
      startTime,
      endTime,
      recurrence,
      recurrenceGroup,
      createdAt: new Date().toISOString()
    };
  }

  function createCatalogSeedState(catalog) {
    const semester = catalog.semester;
    const subjects = catalog.subjects.map((definition) => {
      const units = definition.units || [];
      return makeSubject({
        id: definition.id,
        name: definition.name,
        subtitle: definition.subtitle,
        category: definition.category,
        color: definition.color,
        soft: definition.soft,
        iconName: definition.icon,
        description: definition.description,
        examWindowStart: definition.examWeight ? semester.examWindowStart : null,
        examWindowEnd: definition.examWeight ? semester.examWindowEnd : null,
        examWeight: definition.examWeight || null,
        routines: definition.routines || [],
        knowledgePoints: units.map((unit) => {
          const pointId = uid("kp");
          return {
            id: pointId,
            chapter: unit.chapter || "",
            code: unit.code || "",
            title: `${unit.code ? `${unit.code} ` : ""}${unit.title}`,
            status: "new",
            estimatedMinutes: Number(unit.minutes) || (unit.size === "small" ? 30 : 40),
            size: unit.size || "large",
            importance: unit.importance || "important",
            details: unit.details || "",
            children: (unit.children || []).map((child, index) => ({
              id: `${pointId}-item-${index + 1}`,
              code: child.code || "",
              title: child.title,
              requirement: child.requirement || "理解",
              stars: Number(child.stars) || 2
            })),
            updatedAt: new Date().toISOString()
          };
        })
      });
    });

    return {
      version: 1,
      dataVersion: catalog.dataVersion,
      createdAt: new Date().toISOString(),
      xp: 0,
      xpCategories: {
        academic: 0,
        research: 0,
        competition: 0,
        volunteer: 0,
        interpersonal: 0,
        daily: 0
      },
      xpWeights: { ...DEFAULT_XP_WEIGHTS },
      subjects,
      projects: [
        {
          id: "dachuang",
          name: "大创项目",
          subtitle: "研究与方案推进",
          description: "记录项目工作、下一步行动和资料。",
          color: "#3f745f",
          soft: "#dceadf",
          icon: "sprout",
          featured: false,
          milestones: []
        },
        {
          id: "business",
          name: "商学院竞赛",
          subtitle: "商业分析与协作",
          description: "推进交付物、协作材料和下一步行动。",
          color: "#b9604d",
          soft: "#f4dfd8",
          icon: "briefcase-business",
          featured: true,
          milestones: []
        }
      ],
      tasks: [],
      logs: [],
      attachments: [],
      journalEntries: [],
      grammarProgress: {},
      grammarCompletions: [],
      grammarReviews: {},
      grammarNotes: {},
      grammarQuickSkips: {},
      knowledgeItemState: {},
      languageFocus: {},
      languageMetrics: {
        trialStartDate: localDateKey(),
        vocabulary: [],
        practice: []
      },
      languageRewards: {
        japanese: {
          targetName: "JLPT 一年真题会员",
          targetPoints: 1000,
          availablePoints: 505,
          lockedPoints: 100,
          unlockDate: "2026-12-21",
          conditionalBonus: 100,
          updatedAt: null
        }
      },
      scheduleRules: catalog.scheduleRules.map((rule) => ({ ...rule, weeks: [...rule.weeks] })),
      languagePlan: catalog.languagePlan
        ? JSON.parse(JSON.stringify(catalog.languagePlan))
        : { tasks: [], phaseRules: [] },
      planner: {
        semesterName: semester.name,
        semesterStartDate: semester.semesterStartDate,
        totalWeeks: semester.totalWeeks,
        planningStartDate:
          semester.planningStartDate < localDateKey()
            ? localDateKey()
            : semester.planningStartDate,
        examWindowStart: semester.examWindowStart,
        examWindowEnd: semester.examWindowEnd,
        suggestions: [],
        generatedAt: null
      },
      reviews: {}
    };
  }

  function createSeedState() {
    if (window.XUEJI_CATALOG?.subjects?.length) {
      return createCatalogSeedState(window.XUEJI_CATALOG);
    }
    const today = localDateKey();
    const yesterday = dateWithOffset(-1);
    const twoDaysAgo = dateWithOffset(-2);
    const threeDaysAgo = dateWithOffset(-3);

    const organic = makeSubject({
      id: "organic",
      name: "有机化学",
      subtitle: "反应机理 · 官能团",
      category: "course",
      color: "#d35f49",
      soft: "#f7dfd8",
      iconName: "flask-conical",
      description: "把反应路径、机理和代表性官能团串成一张可回看的知识网络。",
      examWindowStart: "2027-01-07",
      examWindowEnd: "2027-01-14",
      examWeight: "medium",
      knowledgePoints: [
        makeKp("第 6 章", "立体化学与手性", "understood"),
        makeKp("第 7 章", "亲核取代反应", "learning"),
        makeKp("第 7 章", "消除反应与竞争路径", "new"),
        makeKp("第 8 章", "芳香族亲电取代", "learning"),
        makeKp("第 8 章", "定位效应", "new"),
        makeKp("第 9 章", "羰基化合物的加成", "new")
      ]
    });

    const physical = makeSubject({
      id: "physical",
      name: "物理化学",
      subtitle: "热力学 · 动力学",
      category: "course",
      color: "#477b89",
      soft: "#dce9ec",
      iconName: "atom",
      description: "关注公式成立条件、状态函数与典型题之间的迁移关系。",
      examWindowStart: "2027-01-07",
      examWindowEnd: "2027-01-14",
      examWeight: "high",
      knowledgePoints: [
        makeKp("第 2 章", "热力学第一定律", "mastered"),
        makeKp("第 2 章", "焓与热容", "understood"),
        makeKp("第 3 章", "熵与热力学第二定律", "learning"),
        makeKp("第 3 章", "吉布斯自由能", "learning"),
        makeKp("第 4 章", "化学势与相平衡", "new")
      ]
    });

    const anatomy = makeSubject({
      id: "anatomy",
      name: "系统解剖学",
      subtitle: "结构 · 通路 · 空间关系",
      category: "course",
      color: "#947451",
      soft: "#eee3d5",
      iconName: "book-open",
      description: "用结构图和传导通路建立空间记忆，及时标记容易混淆的部分。",
      examWindowStart: "2027-01-07",
      examWindowEnd: "2027-01-14",
      examWeight: "high",
      knowledgePoints: [
        makeKp("运动系统", "上肢骨与关节", "mastered"),
        makeKp("运动系统", "下肢肌群", "understood"),
        makeKp("神经系统", "脑神经组成", "learning"),
        makeKp("神经系统", "感觉传导通路", "new"),
        makeKp("内脏学", "消化系统结构", "learning")
      ]
    });

    const probability = makeSubject({
      id: "probability",
      name: "概率统计",
      subtitle: "分布 · 推断 · 应用",
      category: "course",
      color: "#6f75a5",
      soft: "#e5e5f2",
      iconName: "chart-no-axes-combined",
      description: "把概念、典型分布和题型拆开理解，避免只记解题步骤。",
      examWindowStart: "2027-01-07",
      examWindowEnd: "2027-01-14",
      examWeight: "medium",
      knowledgePoints: [
        makeKp("第 3 章", "随机变量与分布函数", "mastered"),
        makeKp("第 4 章", "常见概率分布", "understood"),
        makeKp("第 6 章", "参数估计", "learning"),
        makeKp("第 7 章", "假设检验", "learning"),
        makeKp("第 8 章", "方差分析与回归", "new")
      ]
    });

    const marxism = makeSubject({
      id: "marxism",
      name: "马克思主义基本原理",
      subtitle: "概念 · 原理 · 现实问题",
      category: "course",
      color: "#a26055",
      soft: "#f1dedb",
      iconName: "scroll-text",
      description: "围绕核心概念和论证结构整理材料，准备实践报告与期末复习。",
      examWindowStart: "2027-01-07",
      examWindowEnd: "2027-01-14",
      examWeight: "low",
      knowledgePoints: [
        makeKp("导论", "马克思主义的创立、发展与当代价值", "understood", 45),
        makeKp("第一章", "世界的物质性及发展规律", "learning", 90),
        makeKp("第二章", "实践与认识及其发展规律", "new", 80),
        makeKp("第三章", "人类社会及其发展规律", "new", 80),
        makeKp("第四章", "资本主义的本质及规律", "new", 90),
        makeKp("第五章", "资本主义上层建筑", "new", 60),
        makeKp("第六章", "社会主义的发展及其规律", "new", 70),
        makeKp("第七章", "共产主义崇高理想及其最终实现", "new", 60)
      ]
    });

    const xiThought = makeSubject({
      id: "xi-thought",
      name: "习近平新时代中国特色社会主义思想概论",
      subtitle: "新时代 · 中国式现代化",
      category: "course",
      color: "#9d4e49",
      soft: "#f3dcd9",
      iconName: "scroll-text",
      description: "以课程重点和老师复习范围为主，保持低负担、按节点推进。",
      examWindowStart: "2027-01-07",
      examWindowEnd: "2027-01-14",
      examWeight: "low",
      knowledgePoints: []
    });

    const english = makeSubject({
      id: "english",
      name: "英语",
      subtitle: "CET-6 · 能力推进",
      category: "language",
      color: "#367a69",
      soft: "#d8ebe4",
      iconName: "languages",
      description: "用保底任务维持输入频率，在考前增加精听、阅读和写作输出。",
      examDate: dateWithOffset(13),
      routines: [
        { id: "english-listening", title: "六级听力精听", meta: "15 分钟" },
        { id: "english-vocab", title: "单词复习", meta: "30 个" }
      ],
      knowledgePoints: [
        makeKp("听力", "长对话与讲座结构", "understood"),
        makeKp("阅读", "长篇阅读定位", "learning"),
        makeKp("写作", "议论文结构", "learning"),
        makeKp("翻译", "中国文化主题表达", "new")
      ]
    });

    const japanese = makeSubject({
      id: "japanese",
      name: "日语",
      subtitle: "JLPT N2 · 能力推进",
      category: "language",
      color: "#9a7144",
      soft: "#f2e4cf",
      iconName: "languages",
      description: "保持词汇和听力输入，在考试阶段集中推进语法辨析与阅读速度。",
      examDate: dateWithOffset(26),
      routines: [
        { id: "japanese-vocab", title: "N2 词汇复习", meta: "25 个" },
        { id: "japanese-grammar", title: "文法点精读", meta: "20 分钟" }
      ],
      knowledgePoints: [
        makeKp("词汇", "高频汉字词", "learning"),
        makeKp("语法", "条件与假设表达", "understood"),
        makeKp("阅读", "长篇信息检索", "new"),
        makeKp("听力", "即时应答", "learning")
      ]
    });

    const projects = [
      {
        id: "dachuang",
        name: "大创项目",
        subtitle: "研究与方案推进",
        description: "把调研、讨论和下一步动作留在同一条工作轨迹里。",
        color: "#3f745f",
        soft: "#dceadf",
        icon: "sprout",
        featured: false,
        milestones: [
          makeMilestone({
            title: "确定访谈对象与研究问题",
            deliverable: "访谈对象筛选标准和核心问题清单",
            dueDate: today,
            status: "done",
            completedAt: new Date(addDays(-2).setHours(18, 30, 0, 0)).toISOString()
          }),
          makeMilestone({
            title: "完成访谈提纲修订",
            deliverable: "访谈提纲 v1 和组内确认记录",
            dueDate: dateWithOffset(2)
          }),
          makeMilestone({
            title: "完成第一轮访谈",
            deliverable: "访谈记录汇总与初步编码",
            dueDate: dateWithOffset(9)
          }),
          makeMilestone({
            title: "提交阶段研究汇报",
            deliverable: "阶段汇报 PPT 和问题复盘",
            dueDate: dateWithOffset(18)
          })
        ]
      },
      {
        id: "business",
        name: "商学院竞赛",
        subtitle: "商业分析与协作",
        description: "围绕交付物整理材料、记录进展，并把结论转成下一项行动。",
        color: "#b9604d",
        soft: "#f4dfd8",
        icon: "briefcase-business",
        featured: true,
        milestones: [
          makeMilestone({
            title: "明确赛题与评价标准",
            deliverable: "赛题拆解和评分维度表",
            dueDate: dateWithOffset(-1),
            status: "done",
            completedAt: new Date(addDays(-3).setHours(21, 0, 0, 0)).toISOString()
          }),
          makeMilestone({
            title: "完成市场规模测算",
            deliverable: "市场模型、数据来源和假设说明",
            dueDate: dateWithOffset(3)
          }),
          makeMilestone({
            title: "完成目标用户画像",
            deliverable: "用户画像、需求排序和访谈摘要",
            dueDate: dateWithOffset(7)
          }),
          makeMilestone({
            title: "交付商业计划书初稿",
            deliverable: "完整商业计划书与演示文稿初稿",
            dueDate: dateWithOffset(14)
          })
        ]
      }
    ];

    const taskChem = makeTask({
      title: "复习亲核取代反应机理",
      ownerType: "subject",
      ownerId: organic.id,
      status: "today",
      dueDate: today,
      plannedDate: today
    });
    const taskPhysical = makeTask({
      title: "整理热力学第二定律公式",
      ownerType: "subject",
      ownerId: physical.id,
      status: "today",
      dueDate: dateWithOffset(1),
      plannedDate: today
    });
    const taskEnglish = makeTask({
      title: "六级听力精听",
      ownerType: "subject",
      ownerId: english.id,
      status: "today",
      dueDate: today,
      plannedDate: today,
      routineId: "english-listening",
      routineDate: today
    });
    const taskJapanese = makeTask({
      title: "文法点精读：条件表达",
      ownerType: "subject",
      ownerId: japanese.id,
      status: "today",
      dueDate: today,
      plannedDate: today,
      routineId: "japanese-grammar",
      routineDate: today
    });
    const taskDone = makeTask({
      title: "完成假设检验选择题 1–8",
      ownerType: "subject",
      ownerId: probability.id,
      status: "done",
      dueDate: today,
      plannedDate: today,
      completedAt: new Date().toISOString()
    });

    const tasks = [
      taskChem,
      taskPhysical,
      taskEnglish,
      taskJapanese,
      taskDone,
      makeTask({
        title: "梳理神经系统感觉传导通路",
        ownerType: "subject",
        ownerId: anatomy.id,
        dueDate: dateWithOffset(2)
      }),
      makeTask({
        title: "完成第 7 章假设检验课后题",
        ownerType: "subject",
        ownerId: probability.id,
        dueDate: dateWithOffset(3)
      }),
      makeTask({
        title: "整理实践报告提纲",
        ownerType: "subject",
        ownerId: marxism.id,
        dueDate: dateWithOffset(5)
      }),
      makeTask({
        title: "完成第 8 章习题 1–12",
        ownerType: "subject",
        ownerId: organic.id,
        dueDate: dateWithOffset(4)
      }),
      makeTask({
        title: "修订项目访谈提纲",
        ownerType: "project",
        ownerId: "dachuang",
        dueDate: today
      }),
      makeTask({
        title: "整理商赛市场规模数据",
        ownerType: "project",
        ownerId: "business",
        dueDate: dateWithOffset(2)
      })
    ];

    const logs = [
      {
        id: uid("log"),
        taskId: taskDone.id,
        title: taskDone.title,
        ownerType: "subject",
        ownerId: probability.id,
        summary: "把假设检验的拒绝域和 p 值判断重新过了一遍，易混点是把单双侧检验的条件写完整。",
        createdAt: new Date().toISOString(),
        fileIds: [],
        xp: 20
      },
      {
        id: uid("log"),
        taskId: null,
        title: "整理有机反应机理笔记",
        ownerType: "subject",
        ownerId: organic.id,
        summary: "用箭头推动电子转移的方式重画了 SN1 和 SN2，发现自己在立体化学部分还需要再核对一次。",
        createdAt: new Date(addDays(-1).setHours(20, 20, 0, 0)).toISOString(),
        fileIds: [],
        xp: 20
      },
      {
        id: uid("log"),
        taskId: null,
        title: "大创访谈提纲讨论",
        ownerType: "project",
        ownerId: "dachuang",
        summary: "和组员确认了访谈对象的筛选条件，下一步需要把问题从研究主题改写成更容易回答的开放式问题。",
        createdAt: new Date(addDays(-2).setHours(19, 40, 0, 0)).toISOString(),
        fileIds: [],
        xp: 20
      },
      {
        id: uid("log"),
        taskId: null,
        title: "六级阅读精练",
        ownerType: "subject",
        ownerId: english.id,
        summary: "完成两篇长篇阅读，定位速度有提升，但选项同义替换仍然容易漏看。",
        createdAt: new Date(addDays(-3).setHours(21, 5, 0, 0)).toISOString(),
        fileIds: [],
        xp: 20
      }
    ];

    const scheduleRules = [
      {
        id: uid("schedule"),
        title: "有机化学",
        subjectId: "organic",
        weekday: 1,
        start: "10:15",
        end: "11:55",
        weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
      },
      {
        id: uid("schedule"),
        title: "概率统计",
        subjectId: "probability",
        weekday: 2,
        start: "10:15",
        end: "11:55",
        weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]
      },
      {
        id: uid("schedule"),
        title: "马克思主义基本原理",
        subjectId: "marxism",
        weekday: 3,
        start: "13:50",
        end: "16:25",
        weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
      },
      {
        id: uid("schedule"),
        title: "概率统计",
        subjectId: "probability",
        weekday: 4,
        start: "13:50",
        end: "15:30",
        weeks: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]
      },
      {
        id: uid("schedule"),
        title: "习近平新时代中国特色社会主义思想概论",
        subjectId: "xi-thought",
        weekday: 4,
        start: "19:20",
        end: "21:00",
        weeks: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]
      },
      {
        id: uid("schedule"),
        title: "现代生命科学基础",
        subjectId: null,
        weekday: 6,
        start: "19:20",
        end: "21:55",
        weeks: [5, 6, 7, 9, 10, 11, 12]
      }
    ];

    return {
      version: 1,
      createdAt: new Date().toISOString(),
      xp: 560,
      subjects: [
        organic,
        physical,
        anatomy,
        probability,
        marxism,
        xiThought,
        english,
        japanese
      ],
      projects,
      tasks,
      logs,
      attachments: [],
      scheduleRules,
      planner: {
        semesterName: "2026 秋季学期",
        semesterStartDate: "2026-08-31",
        totalWeeks: 18,
        planningStartDate: dateWithOffset(1),
        examWindowStart: "2027-01-07",
        examWindowEnd: "2027-01-14",
        suggestions: [],
        generatedAt: null
      },
      reviews: {
        [yesterday]: {
          text: "把有机机理重新画了一遍，明天优先处理热力学公式和英语听力。",
          savedAt: new Date(addDays(-1).setHours(22, 10, 0, 0)).toISOString()
        },
        [twoDaysAgo]: {
          text: "项目讨论推进了一步，概率统计还需要在周末补上习题。",
          savedAt: new Date(addDays(-2).setHours(22, 5, 0, 0)).toISOString()
        }
      }
    };
  }

  function ensureDailyRoutines(state) {
    const today = localDateKey();
    state.subjects
      .filter((subject) => subject.category === "language")
      .forEach((subject) => {
        const routineId = `${subject.id}-daily`;
        const baselineTasks = (state.languagePlan?.tasks || []).filter(
          (task) => task.subjectId === subject.id && task.tier === "保底"
        );
        const exists = state.tasks.some(
          (task) =>
            task.ownerType === "subject" &&
            task.ownerId === subject.id &&
            task.routineId === routineId &&
            task.routineDate === today
        );
        if (!exists) {
          const minutes =
            baselineTasks.reduce((sum, task) => sum + Number(task.minutes || 0), 0) ||
            20;
          const title = baselineTasks.length
            ? `${subject.id === "english" ? "英语" : "日语"}保底：${baselineTasks
                .map((task) => task.section)
                .join(" + ")}`
            : subject.routines[0]?.title || `${subject.name}每日保底`;
          state.tasks.push(
            makeTask({
              title,
              ownerType: "subject",
              ownerId: subject.id,
              dueDate: today,
              routineId,
              routineDate: today,
              estimatedMinutes: minutes,
              lane: "baseline",
              completionEvidence: baselineTasks
                .map((task) => task.evidence)
                .filter(Boolean)
                .join("；")
            })
          );
        }
      });
  }

  function ensurePlannerState(state) {
    state.scheduleRules ||= [];
    state.xpWeights ||= { ...DEFAULT_XP_WEIGHTS };
    Object.keys(DEFAULT_XP_WEIGHTS).forEach((category) => {
      state.xpWeights[category] ??= DEFAULT_XP_WEIGHTS[category];
    });
    if (!state.xpCategories) {
      state.xpCategories = {
        academic: 0,
        research: 0,
        competition: 0,
        volunteer: 0,
        interpersonal: 0,
        daily: 0
      };
      if (Number(state.xp) > 0) {
        const academicWeight = Number(state.xpWeights.academic) || 1;
        state.xpCategories.academic = Math.round(Number(state.xp) / academicWeight);
      }
    }
    state.journalEntries ||= [];
    state.journalEntries.forEach((entry) => {
      entry.tags ||= [];
      entry.updates ||= [];
      entry.fileIds ||= [];
    });
    state.grammarProgress ||= {};
    Object.entries(state.grammarProgress).forEach(([grammarId, progress]) => {
      if (!progress || !Object.hasOwn(GRAMMAR_STATUS_META, progress.status)) {
        state.grammarProgress[grammarId] = {
          status: "unseen",
          updatedAt: null
        };
      }
    });
    state.grammarCompletions ||= [];
    state.grammarReviews ||= {};
    state.grammarNotes ||= {};
    state.grammarQuickSkips ||= {};
    state.knowledgeItemState ||= {};
    state.languageFocus ||= {};
    state.languageMetrics ||= {};
    state.languageMetrics.trialStartDate ||= localDateKey();
    state.languageMetrics.vocabulary ||= [];
    state.languageMetrics.practice ||= [];
    state.languageRewards ||= {};
    state.languageRewards.japanese ||= {
      targetName: "JLPT 一年真题会员",
      targetPoints: 1000,
      availablePoints: 505,
      lockedPoints: 100,
      unlockDate: "2026-12-21",
      conditionalBonus: 100,
      updatedAt: null
    };
    if (!Object.keys(state.grammarReviews).length && state.grammarCompletions.length) {
      const latestByGrammar = new Map();
      [...state.grammarCompletions]
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
        .forEach((completion) => {
          latestByGrammar.set(completion.grammarId, completion);
        });
      latestByGrammar.forEach((completion) => {
        const review = createReviewFromCompletion(completion);
        if (review) state.grammarReviews[review.grammarId] = review;
      });
    }
    Object.entries(state.grammarProgress).forEach(([grammarId, progress]) => {
      if (progress?.status !== "productive" || state.grammarReviews[grammarId]) {
        return;
      }
      const reviewedDate =
        progress.updatedAt?.slice(0, 10) || localDateKey();
      state.grammarReviews[grammarId] = {
        grammarId,
        ...createNextGrammarReview(
          null,
          "productive",
          reviewedDate,
          progress.updatedAt || new Date().toISOString()
        )
      };
    });
    state.planner ||= {};
    state.planner.semesterName ||= "2026 秋季学期";
    state.planner.semesterStartDate ||= "2026-08-31";
    state.planner.totalWeeks ||= 18;
    state.planner.planningStartDate ||= dateWithOffset(1);
    state.planner.examWindowStart ||= "2027-01-07";
    state.planner.examWindowEnd ||= "2027-01-14";
    state.planner.suggestions ||= [];
    state.planner.generatedAt ||= null;
    state.planner.mode ||= "week";
    state.planner.coverage ||= null;
    state.languagePlan ||= window.XUEJI_CATALOG?.languagePlan
      ? JSON.parse(JSON.stringify(window.XUEJI_CATALOG.languagePlan))
      : { tasks: [], phaseRules: [] };

    const examDefaults = {
      organic: "medium",
      physical: "high",
      anatomy: "high",
      probability: "medium",
      marxism: "low",
      "xi-thought": "low"
    };
    state.subjects.forEach((subject) => {
      if (Object.hasOwn(examDefaults, subject.id)) {
        subject.examWindowStart ||= state.planner.examWindowStart;
        subject.examWindowEnd ||= state.planner.examWindowEnd;
        subject.examWeight ||= examDefaults[subject.id];
      }
      if (subject.id === "english") {
        subject.examDate ||= "2027-06-12";
      }
      if (subject.id === "japanese") {
        subject.examDate ||= "2027-07-04";
      }
      subject.knowledgePoints ||= [];
      subject.knowledgePoints.forEach((point) => {
        point.estimatedMinutes ||= 40;
        point.children ||= [];
        point.children.forEach((child, index) => {
          child.id ||= `${point.id}-item-${index + 1}`;
        });
      });
    });
    const pointById = new Map();
    state.subjects.forEach((subject) => {
      subject.knowledgePoints.forEach((point) => {
        pointById.set(point.id, point);
      });
    });
    state.tasks.forEach((task) => {
      const sourcePoint =
        task.sourceType === "knowledge-point"
          ? pointById.get(task.sourceId)
          : null;
      (task.knowledgeChecklist || []).forEach((child, index) => {
        const matchingChild =
          sourcePoint?.children[index] ||
          sourcePoint?.children.find(
            (item) => item.code === child.code && item.title === child.title
          );
        child.id ||= matchingChild?.id || `${task.id}-item-${index + 1}`;
      });
    });
    state.planner.suggestions.forEach((suggestion) => {
      const sourcePoint =
        suggestion.sourceType === "knowledge-point"
          ? pointById.get(suggestion.sourceId)
          : null;
      (suggestion.children || []).forEach((child, index) => {
        child.id ||=
          sourcePoint?.children[index]?.id ||
          `${suggestion.id}-item-${index + 1}`;
      });
    });

    if (!state.subjects.some((subject) => subject.id === "xi-thought")) {
      state.subjects.splice(
        Math.max(0, state.subjects.findIndex((subject) => subject.category === "language")),
        0,
        makeSubject({
          id: "xi-thought",
          name: "习近平新时代中国特色社会主义思想概论",
          subtitle: "新时代 · 中国式现代化",
          category: "course",
          color: "#9d4e49",
          soft: "#f3dcd9",
          iconName: "scroll-text",
          description: "以课程重点和老师复习范围为主，保持低负担、按节点推进。",
          examWindowStart: state.planner.examWindowStart,
          examWindowEnd: state.planner.examWindowEnd,
          examWeight: "low",
          knowledgePoints: []
        })
      );
    }

    if (!state.subjects.some((subject) => subject.id === "general")) {
      state.subjects.push(
        makeSubject({
          id: "general",
          name: "日常事务",
          subtitle: "未归类待办",
          category: "general",
          color: "#7b857f",
          soft: "#e9e7e0",
          iconName: "list-todo",
          description: "用于一句话添加的未归类待办、临时事务和提醒。",
          knowledgePoints: []
        })
      );
    }

    state.projects.forEach((project) => {
      project.milestones ||= [];
    });
    state.xp = calculateOverallXp(state);
  }

  function loadState() {
    let stored = null;
    let replacingStoredState = false;
    try {
      stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    } catch {
      stored = null;
    }

    if (
      stored &&
      stored.version === 1 &&
      stored.dataVersion === DATA_VERSION &&
      Array.isArray(stored.subjects)
    ) {
      app.state = stored;
    } else {
      replacingStoredState = Boolean(stored);
      app.state = createSeedState();
    }

    app.state.attachments ||= [];
    app.state.reviews ||= {};
    ensurePlannerState(app.state);
    ensureDailyRoutines(app.state);
    saveState();
    if (replacingStoredState) {
      clearFileStore().catch((error) => {
        console.warn("Could not clear attachments from the previous data version", error);
      });
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(app.state));
    } catch (error) {
      console.error(error);
      showToast("本地数据保存失败，请检查浏览器存储权限。", "error");
    }
  }

  function subjectById(id) {
    return app.state.subjects.find((subject) => subject.id === id) || null;
  }

  function projectById(id) {
    return app.state.projects.find((project) => project.id === id) || null;
  }

  function taskOwner(task) {
    return task.ownerType === "subject"
      ? subjectById(task.ownerId)
      : projectById(task.ownerId);
  }

  function ownerTypeLabel(ownerType) {
    if (ownerType === "subject") return "学科";
    if (ownerType === "project") return "项目";
    if (ownerType === "task") return "任务";
    if (ownerType === "record") return "记录";
    if (ownerType === "knowledge-item") return "知识点";
    return "资料";
  }

  function ownerLabel(ownerType, ownerId) {
    if (ownerType === "subject") return subjectById(ownerId)?.name || "学科";
    if (ownerType === "project") return projectById(ownerId)?.name || "项目";
    if (ownerType === "task") {
      return app.state.tasks.find((task) => task.id === ownerId)?.title || "任务";
    }
    if (ownerType === "record") {
      return app.state.logs.find((log) => log.id === ownerId)?.title || "记录";
    }
    return "资料";
  }

  function subjectProgress(subject) {
    if (!subject.knowledgePoints.length) return 0;
    const total = subject.knowledgePoints.reduce(
      (sum, point) => sum + (STATUS_META[point.status]?.value || 0),
      0
    );
    return Math.round(total / subject.knowledgePoints.length);
  }

  function japaneseGrammarCatalog() {
    const catalog = window.XUEJI_JAPANESE_GRAMMAR;
    return catalog?.entries?.length ? catalog : null;
  }

  function grammarProgressFor(entryId) {
    const progress = app.state.grammarProgress?.[entryId];
    const status = Object.hasOwn(GRAMMAR_STATUS_META, progress?.status)
      ? progress.status
      : "unseen";
    return {
      status,
      updatedAt: progress?.updatedAt || null
    };
  }

  function grammarNoteFor(entryId) {
    return app.state.grammarNotes?.[entryId] || {
      meaning: "",
      connection: "",
      example: "",
      mistakes: "",
      updatedAt: null
    };
  }

  function grammarNoteHasContent(note) {
    return Boolean(
      note?.meaning?.trim() ||
        note?.connection?.trim() ||
        note?.example?.trim() ||
        note?.mistakes?.trim()
    );
  }

  function grammarQuickSkipped(entryId) {
    const skippedAt = app.state.grammarQuickSkips?.[entryId]?.updatedAt;
    if (!skippedAt) return false;
    return localDateKey(new Date(skippedAt)) >= dateWithOffset(-14);
  }

  function grammarReviewFor(entryId) {
    return app.state.grammarReviews?.[entryId] || null;
  }

  function grammarStatusCounts(entries) {
    const counts = Object.fromEntries(
      Object.keys(GRAMMAR_STATUS_META).map((status) => [status, 0])
    );
    entries.forEach((entry) => {
      counts[grammarProgressFor(entry.id).status] += 1;
    });
    return counts;
  }

  function grammarEntryById(entryId) {
    return japaneseGrammarCatalog()?.entries.find((entry) => entry.id === entryId) || null;
  }

  function grammarStatusBadge(status) {
    const label = GRAMMAR_STATUS_META[status]?.label || "未开始";
    return `<span class="grammar-status-badge status-${esc(status)}">${esc(label)}</span>`;
  }

  function renderGrammarRow(entry, levelMeta) {
    const progress = grammarProgressFor(entry.id);
    const note = grammarNoteFor(entry.id);
    const locked = levelMeta.scope === "locked";
    const editable = !locked && !entry.needsReview;
    const isFocus =
      app.state.languageFocus?.japanese?.entryId === entry.id &&
      app.state.languageFocus?.japanese?.date === localDateKey();
    const isQuickSkipped = grammarQuickSkipped(entry.id);
    return `
      <article class="grammar-row${entry.needsReview ? " needs-review" : ""}${locked ? " is-locked" : ""}">
        <span class="grammar-code">${esc(entry.level)} ${entry.order.toString().padStart(3, "0")}</span>
        <div class="grammar-copy">
          <strong lang="ja">${esc(entry.pattern)}</strong>
          <span>
            ${entry.category ? `${esc(entry.category)} · ` : ""}
            第 ${entry.page} 页
            ${grammarNoteHasContent(note) ? `<em class="tiny-badge">${icon("notebook-pen")} 有笔记</em>` : ""}
            ${note.example?.trim() ? `<em class="tiny-badge success">${icon("pen-line")} 有例句</em>` : ""}
            ${note.mistakes?.trim() ? `<em class="tiny-badge warning">${icon("alert-circle")} 错题</em>` : ""}
            ${isQuickSkipped ? `<em class="tiny-badge">${icon("arrow-right")} 快速过</em>` : ""}
            ${entry.needsReview ? `<em class="tiny-badge warning">${icon("alert-circle")} 待核对</em>` : ""}
          </span>
          ${entry.needsReview && entry.reviewReason ? `<small>${esc(entry.reviewReason)}</small>` : ""}
        </div>
        ${
          editable
            ? `<div class="grammar-row-actions">
                <select
                  class="grammar-status-select"
                  data-action="update-grammar"
                  data-id="${esc(entry.id)}"
                  aria-label="${esc(entry.pattern)}掌握状态"
                >
                  ${Object.entries(GRAMMAR_STATUS_META)
                    .map(
                      ([status, meta]) =>
                        `<option value="${esc(status)}" ${progress.status === status ? "selected" : ""}>${esc(meta.label)}</option>`
                    )
                    .join("")}
                </select>
                <button
                  class="grammar-focus-button"
                  type="button"
                  data-action="open-grammar-note"
                  data-id="${esc(entry.id)}"
                  aria-label="编辑语法笔记"
                  title="语法笔记"
                >${icon("notebook-pen")}</button>
                <button
                  class="grammar-focus-button${isFocus ? " is-active" : ""}"
                  type="button"
                  data-action="set-grammar-focus"
                  data-id="${esc(entry.id)}"
                  aria-label="设为今日语法重点"
                  title="设为今日语法重点"
                >${icon("target")}</button>
              </div>`
            : locked
              ? `<span class="tiny-badge">${icon("lock")} 后续解锁</span>`
              : grammarStatusBadge(progress.status)
        }
      </article>
    `;
  }

  function renderJapaneseGrammarPanel() {
    const catalog = japaneseGrammarCatalog();
    if (!catalog) {
      return `
        <article class="panel">
          ${emptyState(
            "book-open",
            "语法库没有加载",
            "请确认 data/japanese-grammar.js 已随页面一起加载。"
          )}
        </article>
      `;
    }

    if (!catalog.levels.some((level) => level.id === app.grammarLevel)) {
      app.grammarLevel = "N5";
    }
    const selectedLevel =
      catalog.levels.find((level) => level.id === app.grammarLevel) ||
      catalog.levels.find((level) => level.id === "N5") ||
      catalog.levels[0];
    const levelEntries = catalog.entries.filter(
      (entry) => entry.level === selectedLevel.id
    );
    const readyLevelEntries = levelEntries.filter((entry) => !entry.needsReview);
    const counts = grammarStatusCounts(readyLevelEntries);
    const activeEntries = catalog.entries.filter((entry) => {
      const level = catalog.levels.find((item) => item.id === entry.level);
      return level?.scope !== "locked";
    });
    const activeReadyEntries = activeEntries.filter((entry) => !entry.needsReview);
    const activeCounts = grammarStatusCounts(activeReadyEntries);
    const activePending = activeEntries.filter((entry) => entry.needsReview).length;
    const touched = activeReadyEntries.filter(
      (entry) => grammarProgressFor(entry.id).status !== "unseen"
    ).length;
    const usable =
      activeCounts.distinguished + activeCounts.productive;
    const examDays = catalog.activeExamDate
      ? Math.max(
          0,
          Math.ceil(
            (dateFromKey(catalog.activeExamDate) - new Date()) / 86400000
          )
        )
      : null;
    const query = app.grammarQuery.trim().toLowerCase();
    const filtered = levelEntries.filter((entry) => {
      const status = grammarProgressFor(entry.id).status;
      const statusMatches =
        app.grammarStatus === "all" ||
        (app.grammarStatus === "pending" && entry.needsReview) ||
        (!entry.needsReview &&
          app.grammarStatus !== "pending" &&
          status === app.grammarStatus);
      const queryMatches =
        !query ||
        `${entry.pattern} ${entry.category} ${entry.page} ${grammarNoteFor(entry.id).meaning} ${grammarNoteFor(entry.id).connection} ${grammarNoteFor(entry.id).example} ${grammarNoteFor(entry.id).mistakes}`
          .toLowerCase()
          .includes(query);
      return statusMatches && queryMatches;
    });
    const visible = filtered.slice(0, app.grammarLimit);
    const remaining = Math.max(0, filtered.length - visible.length);
    const pendingCount = levelEntries.filter((entry) => entry.needsReview).length;
    const statusFilters = [
      ["all", "全部", levelEntries.length],
      ...Object.entries(GRAMMAR_STATUS_META).map(([status, meta]) => [
        status,
        meta.label,
        counts[status]
      ]),
      ["pending", "待核对", pendingCount]
    ];

    return `
      <article class="panel grammar-panel">
        <header class="panel-header grammar-panel-header">
          <div>
            <span class="subject-kicker">Japanese grammar index</span>
            <h2>日语语法库</h2>
            <p>${esc(catalog.sourceTitle)} · 741 条目录已建档。默认从 N5 开始，再进入 N4/N3，N2/N1 暂存。</p>
          </div>
          <div class="grammar-overview">
            <div><strong>${activeReadyEntries.length}</strong><span>正式可学</span></div>
            <div><strong>${touched}</strong><span>已经开始</span></div>
            <div><strong>${usable}</strong><span>能辨析/产出</span></div>
            <div><strong>${activePending}</strong><span>待核对</span></div>
          </div>
        </header>
        <div class="panel-body grammar-panel-body">
          <div class="grammar-context-note">
            <span>${icon("target")} ${examDays === null ? "N3 为当前考试层级" : `距 N3 考试约 ${examDays} 天`}</span>
            <span>${icon("database")} ${catalog.readyCount} 条可用 · ${catalog.reviewCount} 条待核对</span>
          </div>
          <div class="grammar-level-tabs" aria-label="语法级别">
            ${catalog.levels
              .map((level) => {
                const scope = GRAMMAR_LEVEL_SCOPE_META[level.scope];
                return `
                  <button
                    class="grammar-level-tab scope-${esc(scope.className)}${level.id === selectedLevel.id ? " is-active" : ""}"
                    type="button"
                    data-action="grammar-level"
                    data-level="${esc(level.id)}"
                  >
                    <strong>${esc(level.label)}</strong>
                    <span>${level.count} 条 · ${esc(scope.label)}</span>
                  </button>
                `;
              })
              .join("")}
          </div>
          <div class="grammar-toolbar">
            <div class="search-box">
              ${icon("search")}
              <input
                id="grammar-search"
                type="search"
                value="${esc(app.grammarQuery)}"
                placeholder="搜索句型、分类或页码"
                aria-label="搜索语法"
              />
            </div>
            <span class="tiny-badge">${esc(selectedLevel.label)} · ${levelEntries.length} 条</span>
          </div>
          <div class="filter-row grammar-status-filters" aria-label="语法状态筛选">
            ${statusFilters
              .map(
                ([status, label, count]) => `
                  <button
                    class="filter-button${app.grammarStatus === status ? " is-active" : ""}"
                    type="button"
                    data-action="grammar-status"
                    data-status="${esc(status)}"
                  >${esc(label)} <span>${count}</span></button>
                `
              )
              .join("")}
          </div>
          ${
            selectedLevel.scope === "locked"
              ? `<div class="grammar-locked-note">${icon("lock")} <span><strong>${esc(selectedLevel.label)} 是后续层级。</strong> 当前可以查看和搜索，但不能更新掌握状态；完成 N3 阶段后再启用。</span></div>`
              : `<div class="grammar-level-summary">
                  <span>${selectedLevel.scope === "review" ? "回顾策略：只复习不确定或无法辨析的点" : "当前策略：先识别，再辨析，最后用造句或翻译验证产出"}</span>
                </div>`
          }
          <section class="grammar-list" aria-label="${esc(selectedLevel.label)} 语法列表">
            ${
              visible.length
                ? visible.map((entry) => renderGrammarRow(entry, selectedLevel)).join("")
                : emptyState(
                    "search",
                    "没有匹配的语法",
                    "换一个关键词或状态筛选试试。"
                  )
            }
          </section>
          ${
            remaining
              ? `<button class="button button-soft button-small grammar-load-more" type="button" data-action="grammar-show-more">${icon("plus")} 再显示 ${Math.min(80, remaining)} 条</button>`
              : `<p class="grammar-result-count">已显示 ${filtered.length} 条</p>`
          }
        </div>
      </article>
    `;
  }

  function shortSubjectName(subject) {
    const names = {
      organic: "有机",
      physical: "物化",
      anatomy: "系解",
      probability: "概统",
      marxism: "马原",
      "xi-thought": "习概",
      english: "英语",
      japanese: "日语",
      general: "事务"
    };
    return names[subject.id] || subject.name.slice(0, 4);
  }

  function taskSizeLabel(size, minutes) {
    if (size === "deep" || Number(minutes) >= 60) return "深";
    if (size === "small" || Number(minutes) <= 30) return "小";
    return "大";
  }

  function taskCompletionProgress(tasks) {
    if (!tasks.length) return 0;
    return Math.round((tasks.filter((task) => task.status === "done").length / tasks.length) * 100);
  }

  function sortedMilestones(project) {
    return [...(project.milestones || [])].sort((a, b) => {
      if (a.status === "done" && b.status !== "done") return 1;
      if (a.status !== "done" && b.status === "done") return -1;
      return String(a.dueDate).localeCompare(String(b.dueDate));
    });
  }

  function milestoneProgress(project) {
    const milestones = project.milestones || [];
    if (!milestones.length) return 0;
    return Math.round(
      (milestones.filter((milestone) => milestone.status === "done").length / milestones.length) *
        100
    );
  }

  function openTasksFor(ownerType, ownerId) {
    return app.state.tasks
      .filter(
        (task) =>
          task.ownerType === ownerType &&
          task.ownerId === ownerId &&
          task.status !== "done"
      )
      .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  }

  function logsFor(ownerType, ownerId) {
    return app.state.logs
      .filter((log) => log.ownerType === ownerType && log.ownerId === ownerId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  function fileMetadataForOwner(ownerType, ownerId) {
    return app.state.attachments.filter(
      (file) => file.ownerType === ownerType && file.ownerId === ownerId
    );
  }

  function filesForIds(ids = []) {
    return ids
      .map((id) => app.state.attachments.find((file) => file.id === id))
      .filter(Boolean);
  }

  function isDueTodayOrEarlier(dateKey) {
    return Boolean(dateKey) && dateKey <= localDateKey();
  }

  function masterCount() {
    return app.state.subjects.reduce(
      (count, subject) =>
        count + subject.knowledgePoints.filter((point) => point.status === "mastered").length,
      0
    );
  }

  function doneTaskCount() {
    return app.state.tasks.filter((task) => task.status === "done").length;
  }

  function weeklyLogs() {
    const start = dateFromKey(dateWithOffset(-6));
    return app.state.logs.filter((log) => new Date(log.createdAt) >= start);
  }

  const WEEKDAY_NAMES = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const EXAM_WEIGHTS = {
    high: { label: "高", score: 100 },
    medium: { label: "中", score: 65 },
    low: { label: "低", score: 30 }
  };

  const XP_CATEGORY_META = {
    academic: { label: "学业", color: "#477b89" },
    research: { label: "科研", color: "#3f745f" },
    competition: { label: "竞赛", color: "#b9604d" },
    volunteer: { label: "志愿", color: "#8b76a8" },
    interpersonal: { label: "人际", color: "#947451" },
    daily: { label: "日常", color: "#7b857f" }
  };

  const DEFAULT_XP_WEIGHTS = {
    academic: 1,
    research: 0.9,
    competition: 0.9,
    volunteer: 0.7,
    interpersonal: 0.6,
    daily: 0.5
  };

  const JOURNAL_TAGS = ["学习", "科研", "竞赛", "志愿", "讲座", "日常", "人际", "运动"];
  const TAG_CATEGORY_MAP = {
    学习: "academic",
    学业: "academic",
    讲座: "academic",
    科研: "research",
    竞赛: "competition",
    志愿: "volunteer",
    人际: "interpersonal",
    日常: "daily",
    运动: "daily"
  };

  function teachingWeek(dateKey) {
    const start = dateFromKey(app.state.planner.semesterStartDate);
    const current = dateFromKey(dateKey);
    if (!start || !current) return null;
    const startMonday = new Date(start);
    startMonday.setDate(start.getDate() - (weekdayNumber(startMonday) - 1));
    return Math.floor((current - startMonday) / (7 * 86400000)) + 1;
  }

  function scheduleForDate(dateKey) {
    const week = teachingWeek(dateKey);
    const weekday = weekdayNumber(dateFromKey(dateKey));
    if (!week || week < 1) return [];
    return app.state.scheduleRules
      .filter((rule) => rule.weekday === weekday && rule.weeks.includes(week))
      .sort((a, b) => a.start.localeCompare(b.start));
  }

  function studyMinutesForClassCount(classCount) {
    if (classCount <= 0) return 360;
    if (classCount === 1) return 300;
    if (classCount === 2) return 240;
    if (classCount === 3) return 180;
    return 120;
  }

  function studyCapacityForDate(dateKey) {
    return studyMinutesForClassCount(scheduleForDate(dateKey).length);
  }

  function plannedDates(count = 7) {
    const configuredStart = dateFromKey(app.state.planner.planningStartDate);
    const today = dateFromKey(localDateKey());
    const start = configuredStart < today ? today : configuredStart;
    return Array.from({ length: count }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return localDateKey(date);
    });
  }

  function datesUntilExam(dateCountLimit = 60) {
    const startKey = plannedDates(1)[0];
    const start = dateFromKey(startKey);
    const examStart = dateFromKey(app.state.planner.examWindowStart);
    const end = new Date(examStart);
    end.setDate(end.getDate() - 1);
    const count = Math.min(
      dateCountLimit,
      Math.max(1, Math.floor((end - start) / 86400000) + 1)
    );
    return Array.from({ length: count }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return localDateKey(date);
    });
  }

  function datesBetweenKeys(startKey, endKey, limit = 70) {
    const start = dateFromKey(startKey);
    const end = dateFromKey(endKey);
    const count = Math.min(limit, Math.max(1, Math.floor((end - start) / 86400000) + 1));
    return Array.from({ length: count }, (_, index) => {
      const date = new Date(start);
      date.setDate(start.getDate() + index);
      return localDateKey(date);
    });
  }

  function examScoreForSubject(subject) {
    const weight = EXAM_WEIGHTS[subject.examWeight]?.score || 0;
    const progress = subjectProgress(subject);
    const remaining = subject.knowledgePoints.filter(
      (point) => point.status !== "mastered"
    ).length;
    const examStart = subject.examWindowStart || app.state.planner.examWindowStart;
    const daysToExam = examStart
      ? Math.ceil((dateFromKey(examStart) - new Date()) / 86400000)
      : 30;
    const urgency = Math.max(0, 35 - Math.max(0, daysToExam)) * 1.4;
    return weight + urgency + (100 - progress) * 0.45 + remaining * 2;
  }

  function dueScore(task) {
    if (!task.dueDate) return 5;
    const days = Math.round((dateFromKey(task.dueDate) - dateFromKey(localDateKey())) / 86400000);
    if (days < 0) return 300 + Math.min(30, Math.abs(days));
    if (days === 0) return 280;
    if (days === 1) return 260;
    if (days <= 3) return 220;
    if (days <= 7) return 140;
    return 70;
  }

  function makePlannerCandidates() {
    const candidates = [];
    const plannedSources = new Set(
      app.state.tasks
        .filter((task) => task.status !== "done" && task.sourceType && task.sourceId)
        .map((task) => `${task.sourceType}:${task.sourceId}`)
    );
    app.state.tasks
      .filter(
        (task) => task.status === "inbox" && !task.plannerReason && !task.routineId
      )
      .forEach((task) => {
        candidates.push({
          key: `task:${task.id}`,
          sourceType: "task",
          sourceId: task.id,
          academic: false,
          lane: dueScore(task) >= 220 ? "baseline" : "progress",
          title: task.title,
          taskTitle: task.title,
          shortLabel: task.title,
          detail: `${taskOwner(task)?.name || "未分类"} · 已有待办`,
          children: task.knowledgeChecklist || [],
          ownerType: task.ownerType,
          ownerId: task.ownerId,
          minutes: Number(task.estimatedMinutes) || 45,
          score: dueScore(task) + 25,
          reason:
            isDueTodayOrEarlier(task.dueDate)
              ? "即将到期，优先安排"
              : `截止日期 ${relativeDate(task.dueDate)}`
        });
      });

    app.state.subjects.forEach((subject) => {
      if (!subject.examWeight) return;
      const subjectScore = examScoreForSubject(subject);
      subject.knowledgePoints
        .filter((point) => point.status !== "mastered")
        .forEach((point) => {
          if (plannedSources.has(`knowledge-point:${point.id}`)) return;
          const statusBoost =
            point.status === "understood" ? 12 : point.status === "learning" ? 8 : 0;
          candidates.push({
            key: `kp:${subject.id}:${point.id}`,
            sourceType: "knowledge-point",
            sourceId: point.id,
            academic: true,
            lane: "progress",
            title: `${shortSubjectName(subject)} · ${taskSizeLabel(point.size, point.estimatedMinutes)}｜${point.title}`,
            taskTitle: `${shortSubjectName(subject)} · ${taskSizeLabel(point.size, point.estimatedMinutes)}｜${point.title}`,
            shortLabel: `${shortSubjectName(subject)} · ${taskSizeLabel(point.size, point.estimatedMinutes)}`,
            detail: `${point.chapter} · ${point.title}`,
            children: point.children || [],
            ownerType: "subject",
            ownerId: subject.id,
            minutes: Number(point.estimatedMinutes) || 40,
            score: subjectScore + statusBoost,
            reason: `${EXAM_WEIGHTS[subject.examWeight]?.label || ""}权重考试 · ${point.chapter}`
          });
        });
      if (!subject.knowledgePoints.some((point) => point.status !== "mastered")) {
        if (plannedSources.has(`exam-review:${subject.id}`)) return;
        candidates.push({
          key: `general:${subject.id}`,
          sourceType: "exam-review",
          sourceId: subject.id,
          academic: true,
          lane: "progress",
          title: `${shortSubjectName(subject)} · 大｜整理考试重点`,
          taskTitle: `${shortSubjectName(subject)} · 大｜整理考试重点`,
          shortLabel: `${shortSubjectName(subject)} · 大`,
          detail: "整理考试重点与复习范围",
          children: [],
          ownerType: "subject",
          ownerId: subject.id,
          minutes: 40,
          score: subjectScore,
          reason: `${EXAM_WEIGHTS[subject.examWeight]?.label || ""}权重考试 · 待整理复习范围`
        });
      }
    });

    return candidates.sort((a, b) => b.score - a.score);
  }

  function languagePlannerCandidate(subject, dateKey) {
    const planTasks = (app.state.languagePlan?.tasks || []).filter(
      (task) => task.subjectId === subject.id && task.tier === "保底"
    );
    const minutes =
      planTasks.reduce((sum, task) => sum + Number(task.minutes || 0), 0) || 20;
    const detail = planTasks.length
      ? planTasks.map((task) => `${task.id} ${task.name}`).join(" + ")
      : subject.routines[0]?.title || `${subject.name}每日保底`;
    const evidence = [
      ...new Set(planTasks.map((task) => task.evidence).filter(Boolean))
    ].join("；");
    return {
      key: `language:${subject.id}:${dateKey}`,
      sourceType: "language",
      sourceId: `${subject.id}-daily`,
      title: detail,
      taskTitle: detail,
      shortLabel: `${shortSubjectName(subject)} · 保底`,
      detail,
      ownerType: "subject",
      ownerId: subject.id,
      minutes,
      score: 1000,
      reason: `${subject.name}每日保底`,
      completionEvidence: evidence,
      lane: "baseline"
    };
  }

  function languagePlanTaskCandidate(subject, task, dateKey) {
    return {
      key: `language-extra:${task.id}:${dateKey}`,
      sourceType: "language-plan",
      sourceId: task.id,
      title: task.name,
      taskTitle: `${shortSubjectName(subject)} · ${task.section}｜${task.name}`,
      shortLabel: `${shortSubjectName(subject)} · ${task.section}`,
      detail: `${task.id} ${task.name} · ${task.target}`,
      ownerType: "subject",
      ownerId: subject.id,
      minutes: Number(task.minutes) || 10,
      reason: `${task.tier} · ${task.cadence}`,
      completionEvidence: task.evidence,
      defaultWeekdays: task.defaultWeekdays || [],
      optionalDaily: Boolean(task.optionalDaily),
      lane: "stretch"
    };
  }

  function generatePlannerSuggestions(mode = "week") {
    const dates = mode === "exam" ? datesUntilExam() : plannedDates(7);
    const candidates = makePlannerCandidates();
    const usedKeys = new Set();
    const suggestions = [];
    const weeklySubjectCounts = new Map();
    let currentPlanWeek = null;
    const languages = app.state.subjects.filter(
      (subject) => subject.category === "language"
    );

    dates.forEach((dateKey) => {
      const dateWeek = teachingWeek(dateKey);
      if (currentPlanWeek !== null && dateWeek !== currentPlanWeek) {
        weeklySubjectCounts.clear();
      }
      currentPlanWeek = dateWeek;
      let remaining = studyCapacityForDate(dateKey);
      const ownerMinutes = new Map();

      languages.forEach((language) => {
        if (remaining < 15) return;
        const candidate = languagePlannerCandidate(language, dateKey);
        const existingTask = app.state.tasks.find(
          (task) =>
            task.status !== "done" &&
            task.dueDate === dateKey &&
            (task.sourceId === candidate.sourceId ||
              task.routineId === candidate.sourceId)
        );
        if (existingTask) {
          existingTask.estimatedMinutes = candidate.minutes;
          existingTask.completionEvidence = candidate.completionEvidence || "";
        }
        const minutes = Math.min(candidate.minutes, remaining);
        remaining -= minutes;
        suggestions.push({
          id: uid("suggestion"),
          date: dateKey,
          title: candidate.title,
          taskTitle: candidate.taskTitle || candidate.title,
          shortLabel: candidate.shortLabel || candidate.title,
          detail: candidate.detail || candidate.reason,
          children: candidate.children || [],
          ownerType: candidate.ownerType,
          ownerId: candidate.ownerId,
          minutes,
          reason: candidate.reason,
          completionEvidence: candidate.completionEvidence || "",
          sourceType: candidate.sourceType,
          sourceId: candidate.sourceId,
          academic: false,
          lane: candidate.lane || "baseline",
          status: existingTask ? "accepted" : "suggested",
          taskId: existingTask?.id || null
        });
      });

      const weekday = weekdayNumber(dateFromKey(dateKey));
      const dailyCandidates = candidates
        .filter((candidate) => !usedKeys.has(candidate.key))
        .sort((a, b) => {
          const aOwner = ownerMinutes.get(a.ownerId) || 0;
          const bOwner = ownerMinutes.get(b.ownerId) || 0;
          const aPenalty = aOwner >= 50 ? 40 : 0;
          const bPenalty = bOwner >= 50 ? 40 : 0;
          return b.score - bPenalty - (a.score - aPenalty);
        });

      for (const candidate of dailyCandidates) {
        if (remaining < 30) break;
        const dailyOwnerLimit = mode === "exam" ? 120 : 60;
        if ((ownerMinutes.get(candidate.ownerId) || 0) >= dailyOwnerLimit) continue;
        const ownerSubject =
          candidate.ownerType === "subject" ? subjectById(candidate.ownerId) : null;
        const weeklyCount = weeklySubjectCounts.get(candidate.ownerId) || 0;
        const weeklyLimit =
          mode === "exam"
            ? ownerSubject?.examWeight === "low"
              ? 6
              : ownerSubject?.examWeight === "high"
                ? 9
                : 8
            : ownerSubject?.examWeight === "low"
              ? 2
              : ownerSubject?.examWeight === "high"
                ? 5
                : 4;
        if (ownerSubject?.examWeight && weeklyCount >= weeklyLimit) continue;
        const minutes = candidate.minutes;
        if (minutes > remaining) continue;
        usedKeys.add(candidate.key);
        remaining -= minutes;
        ownerMinutes.set(
          candidate.ownerId,
          (ownerMinutes.get(candidate.ownerId) || 0) + minutes
        );
        weeklySubjectCounts.set(candidate.ownerId, weeklyCount + 1);
        suggestions.push({
          id: uid("suggestion"),
          date: dateKey,
          title: candidate.title,
          taskTitle: candidate.taskTitle || candidate.title,
          shortLabel: candidate.shortLabel || candidate.title,
          detail: candidate.detail || candidate.reason,
          children: candidate.children || [],
          ownerType: candidate.ownerType,
          ownerId: candidate.ownerId,
          minutes,
          reason: candidate.reason,
          sourceType: candidate.sourceType,
          sourceId: candidate.sourceId,
          academic: Boolean(candidate.academic),
          lane: candidate.lane || "progress",
          status: "suggested"
        });
      }

      languages.forEach((language) => {
        const weekendTasks = (app.state.languagePlan?.tasks || []).filter(
          (task) =>
            task.subjectId === language.id &&
            (task.defaultWeekdays || []).includes(weekday)
        );
        weekendTasks.forEach((task) => {
          if (remaining < task.minutes) return;
          const candidate = languagePlanTaskCandidate(language, task, dateKey);
          const existingTask = app.state.tasks.find(
            (item) =>
              item.status !== "done" &&
              item.dueDate === dateKey &&
              item.sourceId === candidate.sourceId
          );
          remaining -= candidate.minutes;
          suggestions.push({
            id: uid("suggestion"),
            date: dateKey,
            title: candidate.title,
            taskTitle: candidate.taskTitle,
            shortLabel: candidate.shortLabel,
            detail: candidate.detail,
            children: [],
            ownerType: candidate.ownerType,
            ownerId: candidate.ownerId,
            minutes: candidate.minutes,
            reason: candidate.reason,
            completionEvidence: candidate.completionEvidence,
            sourceType: candidate.sourceType,
            sourceId: candidate.sourceId,
            academic: false,
            lane: candidate.lane || "stretch",
            status: existingTask ? "accepted" : "suggested",
            taskId: existingTask?.id || null
          });
        });
      });

      languages.forEach((language) => {
        const optionalTasks = (app.state.languagePlan?.tasks || []).filter(
          (task) =>
            task.subjectId === language.id &&
            task.optionalDaily &&
            !(task.defaultWeekdays || []).includes(weekday)
        );
        optionalTasks.forEach((task) => {
          if (remaining < task.minutes) return;
          const candidate = languagePlanTaskCandidate(language, task, dateKey);
          const existingTask = app.state.tasks.find(
            (item) =>
              item.status !== "done" &&
              item.dueDate === dateKey &&
              item.sourceId === candidate.sourceId
          );
          remaining -= candidate.minutes;
          suggestions.push({
            id: uid("suggestion"),
            date: dateKey,
            title: candidate.title,
            taskTitle: candidate.taskTitle,
            shortLabel: candidate.shortLabel,
            detail: candidate.detail,
            children: [],
            ownerType: candidate.ownerType,
            ownerId: candidate.ownerId,
            minutes: candidate.minutes,
            reason: `${candidate.reason} · 可选`,
            completionEvidence: candidate.completionEvidence,
            sourceType: candidate.sourceType,
            sourceId: candidate.sourceId,
            academic: false,
            lane: candidate.lane || "stretch",
            status: existingTask ? "accepted" : "suggested",
            taskId: existingTask?.id || null
          });
        });
      });
    });

    app.state.planner.suggestions = suggestions;
    const academicCandidates = candidates.filter((candidate) => candidate.academic);
    const scheduledAcademic = suggestions.filter(
      (suggestion) => suggestion.academic
    ).length;
    app.state.planner.mode = mode;
    app.state.planner.coverage = {
      total: academicCandidates.length,
      scheduled: scheduledAcademic,
      pending: Math.max(0, academicCandidates.length - scheduledAcademic),
      startDate: dates[0],
      endDate: dates[dates.length - 1]
    };
    app.state.planner.generatedAt = new Date().toISOString();
    saveState();
    renderPage();
    showToast(
      mode === "exam"
        ? `已生成至考前的计划，共 ${suggestions.length} 项建议，知识点覆盖 ${scheduledAcademic}/${academicCandidates.length}。`
        : `已生成未来 7 天计划，共 ${suggestions.length} 项建议。`
    );
  }

  function weekExpressionToWeeks(expression) {
    const original = String(expression).trim();
    const normalized = original
      .replace(/\s+/g, "")
      .replace(/第/g, "")
      .replace(/周/g, "")
      .replace(/[–—~至]/g, "-")
      .replace(/、/g, ",");
    const odd = /单/.test(normalized);
    const even = /双/.test(normalized);
    const cleaned = normalized.replace(/[单双]/g, "");
    const weeks = new Set();
    cleaned.split(",").filter(Boolean).forEach((token) => {
      if (token.includes("-")) {
        const [rawStart, rawEnd] = token.split("-").map(Number);
        if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) return;
        for (let week = rawStart; week <= rawEnd; week += 1) {
          if (odd && week % 2 === 0) continue;
          if (even && week % 2 === 1) continue;
          weeks.add(week);
        }
      } else {
        const week = Number(token);
        if (!Number.isFinite(week)) return;
        if (odd && week % 2 === 0) return;
        if (even && week % 2 === 1) return;
        weeks.add(week);
      }
    });
    return [...weeks].sort((a, b) => a - b);
  }

  function weeksToExpression(weeks) {
    const sorted = [...new Set(weeks)].sort((a, b) => a - b);
    const parts = [];
    let start = null;
    let previous = null;
    sorted.forEach((week) => {
      if (start === null) {
        start = week;
        previous = week;
        return;
      }
      if (week === previous + 1) {
        previous = week;
        return;
      }
      parts.push(start === previous ? `${start}` : `${start}-${previous}`);
      start = week;
      previous = week;
    });
    if (start !== null) {
      parts.push(start === previous ? `${start}` : `${start}-${previous}`);
    }
    return `${parts.join("、")}周`;
  }

  function matchSubjectForSchedule(title) {
    const rules = [
      ["有机化学", "organic"],
      ["物理化学", "physical"],
      ["系统解剖学", "anatomy"],
      ["概率统计", "probability"],
      ["马克思主义基本原理", "marxism"],
      ["习近平新时代中国特色社会主义思想", "xi-thought"],
      ["英语", "english"],
      ["日语", "japanese"]
    ];
    return rules.find(([keyword]) => title.includes(keyword))?.[1] || null;
  }

  function parseScheduleText(text) {
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/\\+$/, "").trim())
      .filter(Boolean);
    const rules = [];
    const errors = [];
    const weekdayMap = Object.fromEntries(
      WEEKDAY_NAMES.slice(1).map((name, index) => [name, index + 1])
    );

    lines.forEach((line, index) => {
      if (!line.includes("|") && line.includes("无课")) return;
      const parts = line.split("|").map((part) => part.trim());
      if (parts.length < 5) {
        errors.push(`第 ${index + 1} 行缺少字段`);
        return;
      }
      const [weekdayName, start, end, title, weekText] = parts;
      const weekday = weekdayMap[weekdayName];
      if (!weekday || !/^\d{1,2}:\d{2}$/.test(start) || !/^\d{1,2}:\d{2}$/.test(end)) {
        errors.push(`第 ${index + 1} 行星期或时间格式无效`);
        return;
      }
      const weeks = weekExpressionToWeeks(weekText);
      if (!weeks.length) {
        errors.push(`第 ${index + 1} 行周次无法识别`);
        return;
      }
      rules.push({
        id: uid("schedule"),
        title,
        subjectId: matchSubjectForSchedule(title),
        weekday,
        start,
        end,
        weeks
      });
    });

    return { rules, errors };
  }

  function scheduleRulesToText() {
    return app.state.scheduleRules
      .map(
        (rule) =>
          `${WEEKDAY_NAMES[rule.weekday]} | ${rule.start} | ${rule.end} | ${rule.title} | ${weeksToExpression(rule.weeks)}`
      )
      .join("\n");
  }

  function taskDueBadge(task) {
    if (task.status === "done") {
      return `<span class="tiny-badge success">${icon("check")} 已完成</span>`;
    }
    const label = relativeDate(task.dueDate);
    const warning = isDueTodayOrEarlier(task.dueDate) ? " warning" : "";
    return `<span class="tiny-badge${warning}">${icon("calendar-days")} ${esc(label)}</span>`;
  }

  function laneBadge(lane) {
    if (!lane) return "";
    const labels = {
      baseline: "保底",
      progress: "推进",
      stretch: "加餐"
    };
    return `<em class="lane-badge lane-${esc(lane)}">${labels[lane] || "任务"}</em>`;
  }

  function ownerChip(task, onDark = false) {
    const owner = taskOwner(task);
    const color = owner?.color || "#254b3d";
    const soft = owner?.soft || "#dce8dc";
    return `<span class="subject-chip${onDark ? " on-dark" : ""}" style="--subject-color:${esc(color)};background:${onDark ? "" : esc(soft)}">${esc(owner?.name || "未分类")}</span>`;
  }

  function taskRow(task, options = {}) {
    const { compact = false } = options;
    const isDone = task.status === "done";
    const canMove = task.status === "inbox";
    const canReturn = task.status === "today";
    const files = fileMetadataForOwner("task", task.id);
    return `
      <article class="task-row${isDone ? " is-done" : ""}" data-task-id="${esc(task.id)}">
        <button
          class="task-check"
          type="button"
          data-action="task-complete"
          data-id="${esc(task.id)}"
          aria-label="${isDone ? "任务已完成" : "完成任务并打卡"}"
          ${isDone ? "disabled" : ""}
        >
          ${icon("check")}
        </button>
        <div class="task-content">
          <div class="task-title-row">
            <p class="task-title">${esc(task.title)}</p>
          </div>
          <div class="task-meta">
            ${laneBadge(task.lane)}
            ${ownerChip(task)}
            ${taskDueBadge(task)}
            ${task.scheduledDate ? `<span>${icon("calendar-days")} ${esc(formatShortDate(task.scheduledDate))}${task.startTime ? ` ${esc(task.startTime)}` : ""}</span>` : ""}
            <span>${icon("clock-3")} ${Number(task.estimatedMinutes) || 45} 分钟</span>
            ${task.plannedDate === localDateKey() && !isDone ? "<span>已加入今天</span>" : ""}
          </div>
        </div>
        <div class="task-actions">
          ${
            task.knowledgeChecklist?.length ||
              task.completionEvidence ||
              task.scheduledDate ||
              task.recurrence
              ? `<button class="task-action" type="button" data-action="task-details" data-id="${esc(task.id)}" aria-label="查看任务知识点" data-tooltip="知识点清单">${icon("book-open")}</button>`
              : ""
          }
          ${
            compact
              ? ""
              : `<button class="task-action" type="button" data-action="task-files" data-id="${esc(task.id)}" aria-label="管理任务附件" data-tooltip="任务附件">
                  ${icon("paperclip")}${files.length ? `<span class="sr-only">${files.length} 个附件</span>` : ""}
                </button>`
          }
          ${
            canMove
              ? `<button class="task-action" type="button" data-action="task-move-today" data-id="${esc(task.id)}" aria-label="加入今日" data-tooltip="加入今日">${icon("arrow-right")}</button>`
              : ""
          }
          ${
            canReturn
              ? `<button class="task-action" type="button" data-action="task-return-inbox" data-id="${esc(task.id)}" aria-label="移回待安排" data-tooltip="移回待安排">${icon("undo-2")}</button>`
              : ""
          }
        </div>
      </article>
    `;
  }

  function emptyState(iconName, title, copy, actionHtml = "") {
    return `
      <div class="empty-state">
        <div class="empty-state-icon">${icon(iconName)}</div>
        <h3>${esc(title)}</h3>
        <p>${esc(copy)}</p>
        ${actionHtml}
      </div>
    `;
  }

  function renderTaskList(tasks, emptyIcon = "circle-check") {
    if (!tasks.length) {
      return emptyState(
        emptyIcon,
        "这里暂时很安静",
        "创建任务，或者从待安排里挑选今天最值得推进的几件事。",
        `<button class="button button-soft button-small" type="button" data-action="new-task">${icon("plus")} 新建任务</button>`
      );
    }
    return `<div class="task-list">${tasks.map((task) => taskRow(task)).join("")}</div>`;
  }

  function progressItem(subject) {
    const percent = subjectProgress(subject);
    return `
      <div class="progress-item">
        <div class="progress-top">
          <strong>${esc(subject.name)}</strong>
          <span>${percent}%</span>
        </div>
        <div class="progress-track" role="progressbar" aria-label="${esc(subject.name)}知识点进度" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100">
          <div class="progress-fill" style="width:${percent}%;--progress-color:${esc(subject.color)}"></div>
        </div>
      </div>
    `;
  }

  function deadlineRows() {
    return app.state.tasks
      .filter((task) => task.status !== "done" && task.dueDate)
      .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
      .slice(0, 5)
      .map((task) => {
        const { day, month } = dateTileParts(task.dueDate);
        const urgent = isDueTodayOrEarlier(task.dueDate);
        return `
          <div class="deadline-row${urgent ? " is-urgent" : ""}">
            <div class="date-tile">
              <strong>${esc(day)}</strong>
              <span>${esc(month)}</span>
            </div>
            <div class="deadline-copy">
              <strong>${esc(task.title)}</strong>
              <span>${esc(taskOwner(task)?.name || "未分类")} · ${esc(relativeDate(task.dueDate))}</span>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function languageTodayTasks(subject) {
    const today = localDateKey();
    return app.state.tasks
      .filter(
        (task) =>
          task.ownerType === "subject" &&
          task.ownerId === subject.id &&
          (task.routineDate === today ||
            task.plannedDate === today ||
            (task.status === "done" && task.completedAt?.slice(0, 10) === today))
      )
      .sort((a, b) => {
        if (a.status === "done" && b.status !== "done") return 1;
        if (a.status !== "done" && b.status === "done") return -1;
        return String(a.title).localeCompare(String(b.title), "zh-CN");
      });
  }

  function languageTrialInfo() {
    const startDate =
      app.state.languageMetrics?.trialStartDate || "2026-12-09";
    const elapsed =
      Math.floor(
        (dateFromKey(localDateKey()) - dateFromKey(startDate)) / 86400000
      ) + 1;
    const day = Math.max(1, elapsed);
    return {
      day,
      active: day <= LANGUAGE_TRIAL_DAYS,
      remaining: Math.max(0, LANGUAGE_TRIAL_DAYS - day + 1)
    };
  }

  function languageVocabularyForDate(subjectId, dateKey = localDateKey()) {
    return app.state.languageMetrics.vocabulary
      .filter(
        (entry) => entry.subjectId === subjectId && entry.date === dateKey
      )
      .reduce(
        (summary, entry) => ({
          newCount: summary.newCount + Number(entry.newCount || 0),
          reviewCount: summary.reviewCount + Number(entry.reviewCount || 0),
          fuzzyCount: summary.fuzzyCount + Number(entry.fuzzyCount || 0),
          minutes: summary.minutes + Number(entry.minutes || 0)
        }),
        { newCount: 0, reviewCount: 0, fuzzyCount: 0, minutes: 0 }
      );
  }

  function languagePracticeForDate(subjectId, dateKey = localDateKey()) {
    return app.state.languageMetrics.practice
      .filter(
        (entry) => entry.subjectId === subjectId && entry.date === dateKey
      )
      .reduce(
        (summary, entry) => ({
          questionCount:
            summary.questionCount + Number(entry.questionCount || 0),
          gradedQuestionCount:
            summary.gradedQuestionCount +
            (entry.correctCount === null ||
            entry.correctCount === undefined ||
            entry.correctCount === ""
              ? 0
              : Number(entry.questionCount || 0)),
          correctCount: summary.correctCount + Number(entry.correctCount || 0),
          minutes: summary.minutes + Number(entry.minutes || 0),
          sets: summary.sets + 1
        }),
        {
          questionCount: 0,
          gradedQuestionCount: 0,
          correctCount: 0,
          minutes: 0,
          sets: 0
        }
      );
  }

  function languagePracticeAccuracy(summary) {
    if (!summary.gradedQuestionCount) return null;
    return Math.round((summary.correctCount / summary.gradedQuestionCount) * 100);
  }

  function languageSevenDaySummary(subjectId) {
    const dates = Array.from({ length: 7 }, (_, index) =>
      dateWithOffset(index - 6)
    );
    return dates.map((dateKey) => {
      const vocabulary = languageVocabularyForDate(subjectId, dateKey);
      const practice = languagePracticeForDate(subjectId, dateKey);
      return {
        dateKey,
        vocabulary,
        practice,
        accuracy: languagePracticeAccuracy(practice)
      };
    });
  }

  function grammarLastCompletion(entryId) {
    return [...app.state.grammarCompletions]
      .filter((entry) => entry.grammarId === entryId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))[0] || null;
  }

  function grammarCompletedOn(entryId, dateKey) {
    return app.state.grammarCompletions.some(
      (entry) => entry.grammarId === entryId && entry.date === dateKey
    );
  }

  function grammarFocusEntry() {
    const catalog = japaneseGrammarCatalog();
    if (!catalog) return null;
    const today = localDateKey();
    const manual = app.state.languageFocus?.japanese;
    if (manual?.entryId && manual.date === today) {
      const entry = catalog.entries.find((item) => item.id === manual.entryId);
      const level = catalog.levels.find((item) => item.id === entry?.level);
      if (entry && level?.scope !== "locked" && !entry.needsReview) {
        const review = grammarReviewFor(entry.id);
        return {
          entry,
          manual: true,
          completed: grammarCompletedOn(entry.id, today),
          kind: grammarReviewIsDue(review, today) ? "review" : "new",
          review,
          backlog: 0
        };
      }
    }

    const dueReviews = catalog.entries
      .filter((entry) => {
        const level = catalog.levels.find((item) => item.id === entry.level);
        const review = grammarReviewFor(entry.id);
        return (
          !entry.needsReview &&
          level?.scope !== "locked" &&
          grammarReviewIsDue(review, today) &&
          !grammarCompletedOn(entry.id, today)
        );
      })
      .sort((a, b) => {
        const reviewA = grammarReviewFor(a.id);
        const reviewB = grammarReviewFor(b.id);
        const dateCompare = String(reviewA?.dueDate).localeCompare(
          String(reviewB?.dueDate)
        );
        if (dateCompare) return dateCompare;
        return Number(reviewB?.lapses || 0) - Number(reviewA?.lapses || 0);
      });
    if (dueReviews.length) {
      const entry = dueReviews[0];
      return {
        entry,
        manual: false,
        completed: false,
        kind: "review",
        review: grammarReviewFor(entry.id),
        backlog: dueReviews.length
      };
    }

    const recentCutoff = dateWithOffset(-2);
    const candidates = catalog.entries.filter((entry) => {
      if (
        entry.needsReview ||
        grammarCompletedOn(entry.id, today) ||
        grammarQuickSkipped(entry.id) ||
        grammarReviewFor(entry.id) ||
        grammarProgressFor(entry.id).status === "productive"
      ) {
        return false;
      }
      const level = catalog.levels.find((item) => item.id === entry.level);
      if (level?.scope === "locked") return false;
      const completion = grammarLastCompletion(entry.id);
      return !completion || completion.date <= recentCutoff;
    });
    const statusRank = { recognized: 0, unseen: 1, distinguished: 2 };
    candidates.sort((a, b) => {
      const statusDifference =
        (statusRank[grammarProgressFor(a.id).status] ?? 3) -
        (statusRank[grammarProgressFor(b.id).status] ?? 3);
      if (statusDifference) return statusDifference;
      const levelDifference =
        (a.level === "N5" ? 0 : a.level === "N4" ? 1 : 2) -
        (b.level === "N5" ? 0 : b.level === "N4" ? 1 : 2);
      if (levelDifference) return levelDifference;
      return a.order - b.order;
    });
    return candidates.length
      ? {
          entry: candidates[0],
          manual: false,
          completed: false,
          kind: "new",
          review: null,
          backlog: 0
        }
      : null;
  }

  function renderLanguageFocus(subject) {
    if (subject.id !== "japanese") return "";
    const focus = grammarFocusEntry();
    if (!focus) {
      return `
        <div class="language-focus-card is-complete">
          ${icon("circle-check")}
          <div>
            <strong>今天没有待推送的 N3 语法</strong>
            <span>可以进入语法库自己选择回顾内容。</span>
          </div>
        </div>
      `;
    }
    const progress = grammarProgressFor(focus.entry.id);
    const overdueDays =
      focus.review?.dueDate
        ? Math.max(
            0,
            Math.round(
              (dateFromKey(localDateKey()) - dateFromKey(focus.review.dueDate)) /
                86400000
            )
          )
        : 0;
    const reviewLabel =
      focus.kind === "review"
        ? overdueDays
          ? `逾期 ${overdueDays} 天`
          : "今日到期复习"
        : "新语法";
    const latestCompletion = grammarLastCompletion(focus.entry.id);
    const nextReview = grammarReviewFor(focus.entry.id);
    return `
      <div class="language-focus-card${focus.completed ? " is-complete" : ""}">
        <span class="language-focus-kicker">${focus.completed ? "今日语法已完成" : focus.manual ? "你选择的今日语法" : focus.kind === "review" ? `${reviewLabel}${focus.backlog > 1 ? ` · 共 ${focus.backlog} 条到期` : ""}` : "复习已清空，优先推送新语法"}</span>
        <strong lang="ja">${esc(focus.entry.pattern)}</strong>
        <span>${esc(focus.entry.level)} · 第 ${focus.entry.page} 页 · ${esc(GRAMMAR_STATUS_META[progress.status].label)}${nextReview?.dueDate ? ` · 下次 ${esc(formatShortDate(nextReview.dueDate))}` : ""}</span>
        <div class="language-focus-actions">
          ${
            focus.completed
              ? `<span class="tiny-badge success">${icon("circle-check")} ${latestCompletion?.outcome === "productive" ? "能产出" : "本轮完成"}${nextReview ? ` · 下次 ${esc(formatShortDate(nextReview.dueDate))}` : ""}</span>
                 <button class="text-button" type="button" data-nav="subjects">去语法库再选一条</button>`
              : `<button class="button button-small button-primary" type="button" data-action="complete-grammar-round" data-id="${esc(focus.entry.id)}">${icon("circle-check")} 完成本轮</button>
                 ${focus.kind === "review" ? `<button class="text-button" type="button" data-action="skip-grammar-review" data-id="${esc(focus.entry.id)}">跳过一天</button>` : ""}
                 <button class="text-button" type="button" data-action="choose-grammar-focus" data-id="${esc(focus.entry.id)}">${icon("book-open")} 自己选择</button>`
          }
        </div>
      </div>
    `;
  }

  function renderLanguageMetrics(subject) {
    const vocabulary = languageVocabularyForDate(subject.id);
    const practice = languagePracticeForDate(subject.id);
    const accuracy = languagePracticeAccuracy(practice);
    return `
      <div class="language-metric-grid">
        <span><strong>${vocabulary.newCount}</strong> 今日新词</span>
        <span><strong>${vocabulary.reviewCount}</strong> 今日复习</span>
        <span><strong>${practice.questionCount}</strong> 今日练题</span>
        <span><strong>${accuracy === null ? "—" : `${accuracy}%`}</strong> 正确率</span>
      </div>
      <div class="language-card-actions">
        <button class="text-button" type="button" data-action="record-language-vocabulary" data-id="${esc(subject.id)}">${icon("plus")} 记录词汇</button>
        <button class="text-button" type="button" data-action="record-language-practice" data-id="${esc(subject.id)}">${icon("plus")} 记录练题</button>
      </div>
    `;
  }

  function renderLanguageCard(subject) {
    const tasks = languageTodayTasks(subject);
    const examDays = subject.examDate
      ? Math.max(0, Math.ceil((dateFromKey(subject.examDate) - new Date()) / 86400000))
      : null;
    const examLabel =
      subject.id === "english"
        ? `六级预计 6/12–19${examDays === null ? "" : ` · 最早 ${examDays} 天`}`
        : subject.id === "japanese"
          ? `N3 7/4${examDays === null ? "" : ` · ${examDays} 天`}`
          : examDays === null
            ? "长期学习"
            : `距考试 ${examDays} 天`;
    const taskHtml = tasks.length
      ? tasks
          .slice(0, 3)
          .map(
            (task) => `
              <div class="micro-task${task.status === "done" ? " is-done" : ""}">
                <button class="micro-check" type="button" data-action="task-complete" data-id="${esc(task.id)}" aria-label="${task.status === "done" ? "已完成" : "完成" + esc(task.title)}" ${task.status === "done" ? "disabled" : ""}>
                  ${icon("check")}
                </button>
                <span>${esc(task.title)}</span>
              </div>
            `
          )
          .join("")
      : `<div class="micro-task"><span class="muted">今天还没有语言任务</span></div>`;
    return `
      <div class="language-card">
        <div class="language-head">
          <div class="language-name">
            <span class="language-mark" style="--subject-color:${esc(subject.color)}">${subject.id === "english" ? "EN" : "JP"}</span>
            ${esc(subject.name)}
          </div>
          <span class="language-exam">${esc(examLabel)}</span>
        </div>
        ${taskHtml}
        ${renderLanguageMetrics(subject)}
        ${renderLanguageFocus(subject)}
      </div>
    `;
  }

  function renderLanguagePerformancePanel(subject) {
    const week = languageSevenDaySummary(subject.id);
    const totals = week.reduce(
      (summary, day) => ({
        newCount: summary.newCount + day.vocabulary.newCount,
        reviewCount: summary.reviewCount + day.vocabulary.reviewCount,
        questionCount: summary.questionCount + day.practice.questionCount,
        gradedQuestionCount:
          summary.gradedQuestionCount + day.practice.gradedQuestionCount,
        correctCount: summary.correctCount + day.practice.correctCount
      }),
      {
        newCount: 0,
        reviewCount: 0,
        questionCount: 0,
        gradedQuestionCount: 0,
        correctCount: 0
      }
    );
    const accuracy = totals.gradedQuestionCount
      ? Math.round((totals.correctCount / totals.gradedQuestionCount) * 100)
      : null;
    const maxDailyQuestions = Math.max(
      1,
      ...week.map((day) => day.practice.questionCount)
    );

    return `
      <article class="panel language-performance-panel">
        <header class="panel-header">
          <div>
            <h2>语言实际执行</h2>
            <p>只记录已经从外部工具带回的结果，不复制词库和题库。</p>
          </div>
          <div class="language-card-actions">
            <button class="button button-soft button-small" type="button" data-action="record-language-vocabulary" data-id="${esc(subject.id)}">${icon("plus")} 词汇</button>
            <button class="button button-soft button-small" type="button" data-action="record-language-practice" data-id="${esc(subject.id)}">${icon("plus")} 练题</button>
          </div>
        </header>
        <div class="panel-body">
          <div class="language-week-totals">
            <div><strong>${totals.newCount}</strong><span>近 7 天新词</span></div>
            <div><strong>${totals.reviewCount}</strong><span>近 7 天复习</span></div>
            <div><strong>${totals.questionCount}</strong><span>近 7 天题量</span></div>
            <div><strong>${accuracy === null ? "—" : `${accuracy}%`}</strong><span>近 7 天正确率</span></div>
          </div>
          <div class="language-week-chart" aria-label="近七天练题量">
            ${week
              .map(
                (day) => `
                  <div class="${day.dateKey === localDateKey() ? "is-today" : ""}">
                    <span>${new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(dateFromKey(day.dateKey))}</span>
                    <i style="height:${Math.max(5, Math.round(day.practice.questionCount / maxDailyQuestions * 100))}%"></i>
                    <strong>${day.practice.questionCount || ""}</strong>
                  </div>
                `
              )
              .join("")}
          </div>
          <p class="language-performance-note">
            ${subject.id === "english" ? "英语以词汇维护、听力、写作和翻译为主。" : "日语以识日词汇、N3 语法和 JLPT 分项练题为主。"}
          </p>
        </div>
      </article>
    `;
  }

  function renderLanguageRewardPanel() {
    const reward = app.state.languageRewards?.japanese;
    if (!reward) return "";
    const progress = Math.min(
      100,
      Math.round(
        (Number(reward.availablePoints || 0) /
          Math.max(1, Number(reward.targetPoints || 1000))) *
          100
      )
    );
    return `
      <article class="panel language-reward-panel">
        <header class="panel-header">
          <div>
            <h2>识日积分</h2>
            <p>只做快照，不自动猜测每日随机积分。</p>
          </div>
          <button class="text-button" type="button" data-action="update-language-reward">更新</button>
        </header>
        <div class="panel-body">
          <div class="language-reward-balance">
            <strong>${Number(reward.availablePoints || 0)}</strong>
            <span>/ ${Number(reward.targetPoints || 1000)} 可用积分</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${progress}%;--progress-color:#947451"></div>
          </div>
          <div class="language-reward-meta">
            <span>${esc(reward.targetName)}</span>
            <span>冻结 ${Number(reward.lockedPoints || 0)} · 预计 ${esc(formatShortDate(reward.unlockDate))} 解锁</span>
            ${reward.conditionalBonus ? `<span>条件奖励 ${Number(reward.conditionalBonus)}，到账后手动更新</span>` : ""}
          </div>
        </div>
      </article>
    `;
  }

  function quickAddPanel() {
    return `
      <section class="quick-add-panel">
        <div class="quick-add-copy">
          <span class="subject-kicker">Quick add</span>
          <h2>一句话添加待办</h2>
          <p>例如：明天下午三点复习有机化学第16章40分钟。识别后先确认，不会直接写入。</p>
        </div>
        <form class="quick-add-form" data-form="quick-add">
          <input name="quickText" type="text" required autocomplete="off" placeholder="说出日期、时间、科目和时长……" aria-label="一句话待办" />
          <button class="button button-primary" type="submit">${icon("sparkles")} 识别</button>
        </form>
      </section>
    `;
  }

  function calendarMonthStart(monthKey) {
    const [year, month] = monthKey.split("-").map(Number);
    return new Date(year, month - 1, 1, 12, 0, 0);
  }

  function shiftCalendarMonth(delta) {
    const date = calendarMonthStart(app.calendarMonth);
    date.setMonth(date.getMonth() + delta);
    app.calendarMonth = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const today = localDateKey();
    if (today.startsWith(app.calendarMonth)) {
      app.selectedCalendarDate = today;
    } else {
      app.selectedCalendarDate = localDateKey(
        new Date(date.getFullYear(), date.getMonth(), 1, 12)
      );
    }
  }

  function calendarTasksForDate(dateKey) {
    const taskMap = new Map();
    app.state.tasks
      .filter(
        (task) =>
          task.scheduledDate === dateKey ||
          task.dueDate === dateKey ||
          task.plannedDate === dateKey
      )
      .forEach((task) => taskMap.set(task.id, task));
    return [...taskMap.values()].sort((a, b) => {
      return String(a.startTime || "23:59").localeCompare(String(b.startTime || "23:59"));
    });
  }

  function renderCalendarWidget() {
    const monthStart = calendarMonthStart(app.calendarMonth);
    const firstOffset = weekdayNumber(monthStart) - 1;
    const gridStart = addDays(-firstOffset, monthStart);
    const monthLabel = new Intl.DateTimeFormat("zh-CN", {
      year: "numeric",
      month: "long"
    }).format(monthStart);
    const today = localDateKey();
    const cells = Array.from({ length: 42 }, (_, index) => {
      const date = addDays(index, gridStart);
      const dateKey = localDateKey(date);
      const tasks = calendarTasksForDate(dateKey);
      const classes = scheduleForDate(dateKey);
      const journals = journalEntriesForDate(dateKey);
      const hasDeadline = tasks.some(
        (task) => task.dueDate === dateKey && !task.scheduledDate
      );
      const currentMonth = date.getMonth() === monthStart.getMonth();
      return `
        <button
          class="calendar-cell${currentMonth ? "" : " is-outside"}${dateKey === today ? " is-today" : ""}${dateKey === app.selectedCalendarDate ? " is-selected" : ""}"
          type="button"
          data-action="calendar-select-date"
          data-date="${esc(dateKey)}"
          aria-label="${esc(formatDate(dateKey, true))}，${tasks.length} 项任务，${classes.length} 门课程，${journals.length} 条快记"
        >
          <span>${date.getDate()}</span>
          ${tasks.length || classes.length || journals.length ? `<small>${tasks.length + classes.length + journals.length}</small>` : ""}
          <i class="calendar-dots">
            ${classes.length ? "<b class=\"calendar-dot class-dot\"></b>" : ""}
            ${tasks.some((task) => task.lane === "baseline") ? "<b class=\"calendar-dot baseline-dot\"></b>" : ""}
            ${tasks.some((task) => task.lane !== "baseline" && task.lane) ? "<b class=\"calendar-dot task-dot\"></b>" : ""}
            ${hasDeadline ? "<b class=\"calendar-dot due-dot\"></b>" : ""}
            ${journals.length ? "<b class=\"calendar-dot journal-dot\"></b>" : ""}
          </i>
        </button>
      `;
    });
    const selectedTasks = calendarTasksForDate(app.selectedCalendarDate);
    const selectedClasses = scheduleForDate(app.selectedCalendarDate);
    const selectedJournals = journalEntriesForDate(app.selectedCalendarDate);

    return `
      <article class="panel calendar-panel">
        <header class="calendar-header">
          <div>
            <h2>日历</h2>
            <p>${esc(monthLabel)}</p>
          </div>
          <div class="calendar-nav">
            <button class="mini-icon-button" type="button" data-action="calendar-month" data-delta="-1" aria-label="上个月">${icon("chevron-left")}</button>
            <button class="mini-icon-button" type="button" data-action="calendar-today" aria-label="回到今天">${icon("target")}</button>
            <button class="mini-icon-button" type="button" data-action="calendar-month" data-delta="1" aria-label="下个月">${icon("arrow-right")}</button>
          </div>
        </header>
        <div class="calendar-weekdays">
          ${["一", "二", "三", "四", "五", "六", "日"].map((day) => `<span>${day}</span>`).join("")}
        </div>
        <div class="calendar-grid">${cells.join("")}</div>
        <div class="calendar-agenda">
          <div class="calendar-agenda-head">
            <strong>${esc(formatDate(app.selectedCalendarDate, true))}</strong>
            <div class="calendar-agenda-actions">
              <button class="text-button" type="button" data-action="calendar-quick-add" data-date="${esc(app.selectedCalendarDate)}">${icon("plus")} 待办</button>
              <button class="text-button" type="button" data-action="calendar-journal-add" data-date="${esc(app.selectedCalendarDate)}">${icon("pen-line")} 快记</button>
            </div>
          </div>
          ${selectedClasses
            .map(
              (item) =>
                `<div class="calendar-event is-class"><span>${esc(item.start)}</span><strong>${esc(item.title)}</strong></div>`
            )
            .join("")}
          ${selectedTasks
            .map(
              (task) => `
                <div class="calendar-event${task.status === "done" ? " is-done" : ""}${task.dueDate === app.selectedCalendarDate && !task.scheduledDate ? " is-deadline" : ""}">
                  <span>${task.startTime || (task.dueDate === app.selectedCalendarDate && !task.scheduledDate ? "截止" : "全天")}</span>
                  <strong>${esc(task.title)}</strong>
                  ${laneBadge(task.lane)}
                </div>
              `
            )
            .join("")}
          ${selectedJournals
            .map(
              (entry) => `
                <div class="calendar-event is-journal">
                  <span>${entry.startTime || "日记"}</span>
                  <strong>${esc(entry.title)}</strong>
                  <em class="tiny-badge">${entry.kind === "activity" ? (entry.status === "planned" ? "活动" : "已发生") : "日记"}</em>
                </div>
              `
            )
            .join("")}
          ${
            !selectedClasses.length && !selectedTasks.length && !selectedJournals.length
              ? `<p class="calendar-empty">这一天还没有任务。</p>`
              : ""
          }
        </div>
      </article>
    `;
  }

  function activePlannerSuggestions(dateKey = null) {
    return app.state.planner.suggestions.filter(
      (suggestion) =>
        suggestion.status !== "dismissed" &&
        (!dateKey || suggestion.date === dateKey)
    );
  }

  function renderPlannerSuggestion(suggestion) {
    const owner =
      suggestion.ownerType === "subject"
        ? subjectById(suggestion.ownerId)
        : projectById(suggestion.ownerId);
    const accepted = suggestion.status === "accepted";
    return `
      <div class="planner-suggestion${accepted ? " is-accepted" : ""}">
        <div class="planner-suggestion-copy">
          <strong>${laneBadge(suggestion.lane)} ${esc(suggestion.shortLabel || suggestion.title)}</strong>
          <span>${esc(suggestion.detail || owner?.name || "未分类")} · ${esc(suggestion.reason)}</span>
        </div>
        ${
          suggestion.children?.length || suggestion.completionEvidence
            ? `<button class="mini-icon-button" type="button" data-action="view-suggestion" data-id="${esc(suggestion.id)}" aria-label="查看知识点清单">${icon("book-open")}</button>`
            : `<span></span>`
        }
        <span class="planner-minutes">${suggestion.minutes} 分钟</span>
        ${
          accepted
            ? `<span class="tiny-badge success">${icon("check")} 已加入</span>`
            : `<button class="button button-soft button-small" type="button" data-action="accept-plan-suggestion" data-id="${esc(suggestion.id)}">加入待办</button>`
        }
      </div>
    `;
  }

  function todayPlannerPanel() {
    const today = localDateKey();
    const suggestions = activePlannerSuggestions(today);
    if (!suggestions.length) return "";
    return `
      <article class="panel">
        <header class="panel-header">
          <div>
            <h2>今日规划建议</h2>
            <p>确认后加入待安排，再由你决定今天的执行顺序。</p>
          </div>
          <button class="text-button" type="button" data-nav="planner">查看全周 ${icon("arrow-right")}</button>
        </header>
        <div class="panel-body">
          <div class="today-plan-list">
            ${suggestions
              .map(
                (suggestion) => `
                  <div class="today-plan-item">
                    <div>
                      <strong>${laneBadge(suggestion.lane)} ${esc(suggestion.shortLabel || suggestion.title)}</strong>
                      <span>${suggestion.minutes} 分钟 · ${esc(suggestion.detail || suggestion.reason)}</span>
                    </div>
                    ${
                      suggestion.status === "accepted"
                        ? `<span class="tiny-badge success">已加入</span>`
                        : `<button class="mini-icon-button" type="button" data-action="accept-plan-suggestion" data-id="${esc(suggestion.id)}" aria-label="加入待办">${icon("plus")}</button>`
                    }
                  </div>
                `
              )
              .join("")}
          </div>
        </div>
      </article>
    `;
  }

  function renderToday() {
    const today = localDateKey();
    const todaysTasks = app.state.tasks
      .filter(
        (task) =>
          task.status === "today" ||
          (task.status === "done" && task.completedAt?.slice(0, 10) === today)
      )
      .sort((a, b) => {
        if (a.status === "done" && b.status !== "done") return 1;
        if (a.status !== "done" && b.status === "done") return -1;
        return String(a.dueDate).localeCompare(String(b.dueDate));
      });
    const candidateTasks = app.state.tasks
      .filter((task) => task.status === "inbox")
      .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
    const completedToday = todaysTasks.filter((task) => task.status === "done").length;
    const languages = app.state.subjects.filter((subject) => subject.category === "language");
    const review = app.state.reviews[today];
    const currentTasks = app.taskTab === "today" ? todaysTasks : candidateTasks;
    const level = levelInfo();
    const languageTrial = languageTrialInfo();

    viewRoot.innerHTML = `
      ${quickAddPanel()}

      <section class="stats-grid" aria-label="学习概览">
        <article class="stat-card is-dark">
          <div class="stat-label">${icon("target")} 今日完成</div>
          <div class="stat-value">${completedToday}<small>/ ${todaysTasks.length} 项</small></div>
          <div class="stat-meta">${todaysTasks.length ? "一次只推进眼前这一件" : "今天从一个小目标开始"}</div>
        </article>
        <article class="stat-card">
          <div class="stat-label">${icon("notebook-pen")} 本周记录</div>
          <div class="stat-value">${weeklyLogs().length}<small>条</small></div>
          <div class="stat-meta">学习内容正在形成可回看的轨迹</div>
        </article>
        <article class="stat-card">
          <div class="stat-label">${icon("circle-check")} 已掌握</div>
          <div class="stat-value">${masterCount()}<small>个知识点</small></div>
          <div class="stat-meta">任务完成与知识掌握分开记录</div>
        </article>
        <article class="stat-card is-lime">
          <div class="stat-label">${icon("sparkles")} 成长值</div>
          <div class="stat-value">${level.total}<small>XP</small></div>
          <div class="stat-meta">Lv. ${level.level} · ${esc(level.name)}</div>
        </article>
      </section>

      <section class="dashboard-grid">
        <div class="dashboard-main">
          <article class="panel task-panel">
            <header class="panel-header">
              <div>
                <h2>把今天落到具体行动</h2>
                <p>先选重要任务，完成时顺手留下学习记录。</p>
              </div>
              <div class="task-tabs" role="tablist" aria-label="任务状态">
                <button class="task-tab${app.taskTab === "today" ? " is-active" : ""}" type="button" data-action="task-tab" data-tab="today" role="tab" aria-selected="${app.taskTab === "today"}">今日 ${todaysTasks.length}</button>
                <button class="task-tab${app.taskTab === "inbox" ? " is-active" : ""}" type="button" data-action="task-tab" data-tab="inbox" role="tab" aria-selected="${app.taskTab === "inbox"}">待安排 ${candidateTasks.length}</button>
              </div>
            </header>
            <div class="panel-body" style="padding-top:18px">
              ${renderTaskList(currentTasks, app.taskTab === "today" ? "sun" : "list-todo")}
            </div>
          </article>

          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>语言保底节奏</h2>
                <p>${languageTrial.active ? `真实试用第 ${languageTrial.day} / ${LANGUAGE_TRIAL_DAYS} 天，先积累真实数据。` : "首轮七日试用已结束，可以回顾数据并调整下一阶段。"}</p>
              </div>
              <button class="text-button" type="button" data-nav="subjects">查看语言 <span data-icon="arrow-right"></span></button>
            </header>
            <div class="panel-body">
              <div class="language-list">
                ${languages.map(renderLanguageCard).join("")}
              </div>
            </div>
          </article>
        </div>

        <aside class="dashboard-side">
          ${renderCalendarWidget()}
          ${todayPlannerPanel()}
          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>学科进度</h2>
                <p>按知识点状态计算，而非只数打卡次数。</p>
              </div>
            </header>
            <div class="panel-body">
              <div class="progress-list">
                ${app.state.subjects.map(progressItem).join("")}
              </div>
              <button class="button button-ghost button-small" type="button" data-nav="subjects" style="margin-top:18px">查看学科详情 ${icon("arrow-right")}</button>
            </div>
          </article>

          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>即将到期</h2>
                <p>课程、语言与项目放在同一条时间线上。</p>
              </div>
            </header>
            <div class="panel-body">
              <div class="deadline-list">
                ${deadlineRows() || `<p class="muted" style="font-size:.74rem;margin:0">最近没有截止事项。</p>`}
              </div>
            </div>
          </article>

          <article class="panel review-card">
            <header class="panel-header">
              <div>
                <h2>今日复盘</h2>
                <p>用一句话留下结果、卡点和明天最先做的一件事。</p>
              </div>
            </header>
            <div class="panel-body">
              <textarea id="review-note" aria-label="今日复盘" placeholder="例如：完成了有机机理复习，但立体化学还容易混淆；明天先整理热力学公式。">${esc(review?.text || "")}</textarea>
              <button class="button" type="button" data-action="save-review" style="margin-top:10px">${icon("save")} 保存复盘</button>
              ${
                review?.savedAt
                  ? `<div class="review-saved">${icon("circle-check")} 已在 ${new Date(review.savedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} 保存</div>`
                  : ""
              }
            </div>
          </article>
        </aside>
      </section>
    `;
  }

  function renderPlannerDay(dateKey) {
    const date = dateFromKey(dateKey);
    const classes = scheduleForDate(dateKey);
    const suggestions = activePlannerSuggestions(dateKey);
    const cap = studyCapacityForDate(dateKey);
    const planned = suggestions.reduce(
      (sum, suggestion) => sum + Number(suggestion.minutes || 0),
      0
    );
    const week = teachingWeek(dateKey);
    const weekday = weekdayNumber(date);

    return `
      <article class="panel planner-day">
        <div class="planner-day-head">
          <div class="planner-day-date">
            <span class="planner-day-number">${date.getDate()}</span>
            <div>
              <strong>${WEEKDAY_NAMES[weekday]} · 第 ${week} 周</strong>
              <span>${date.getMonth() + 1} 月 ${date.getDate()} 日</span>
            </div>
          </div>
          <div class="planner-cap">
            <strong>${planned} / ${cap}</strong>
            <span>已排 / 可用分钟</span>
          </div>
        </div>
        <div class="planner-class-list">
          ${
            classes.length
              ? classes
                  .map((item) => {
                    const subject = item.subjectId ? subjectById(item.subjectId) : null;
                    return `<span class="planner-class-pill" style="--subject-color:${esc(subject?.color || "#7b857f")}">${esc(item.title)} · ${esc(item.start)}–${esc(item.end)}</span>`;
                  })
                  .join("")
              : `<span class="planner-class-pill" style="--subject-color:var(--green-bright)">无正式课程</span>`
          }
        </div>
        ${
          suggestions.length
            ? `<div class="planner-suggestion-list">${suggestions
                .map(renderPlannerSuggestion)
                .join("")}</div>`
            : `<div class="planner-day-empty">这一天还没有学习建议。生成计划后会出现在这里。</div>`
        }
      </article>
    `;
  }

  function renderPlanner() {
    const dates = plannedDates(7);
    const suggestions = activePlannerSuggestions();
    const coverage = app.state.planner.coverage;
    const capacityDates =
      app.state.planner.mode === "exam" && coverage?.startDate && coverage?.endDate
        ? datesBetweenKeys(coverage.startDate, coverage.endDate)
        : dates;
    const totalClasses = capacityDates.reduce(
      (sum, dateKey) => sum + scheduleForDate(dateKey).length,
      0
    );
    const totalCapacity = capacityDates.reduce(
      (sum, dateKey) => sum + studyCapacityForDate(dateKey),
      0
    );
    const totalMinutes = suggestions.reduce(
      (sum, suggestion) => sum + Number(suggestion.minutes || 0),
      0
    );
    const laneMinutes = {
      baseline: suggestions
        .filter((suggestion) => suggestion.lane === "baseline")
        .reduce((sum, suggestion) => sum + suggestion.minutes, 0),
      progress: suggestions
        .filter((suggestion) => suggestion.lane === "progress")
        .reduce((sum, suggestion) => sum + suggestion.minutes, 0),
      stretch: suggestions
        .filter((suggestion) => suggestion.lane === "stretch")
        .reduce((sum, suggestion) => sum + suggestion.minutes, 0)
    };
    const pendingCount = suggestions.filter(
      (suggestion) => suggestion.status === "suggested"
    ).length;
    const generatedLabel = app.state.planner.generatedAt
      ? new Date(app.state.planner.generatedAt).toLocaleString("zh-CN", {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit"
        })
      : "尚未生成";
    const startWeek = teachingWeek(dates[0]);
    const endWeek = teachingWeek(dates[6]);
    const weekLabel =
      startWeek === endWeek ? `第 ${startWeek} 周` : `第 ${startWeek}–${endWeek} 周`;

    viewRoot.innerHTML = `
      <section class="planner-banner">
        <div class="planner-banner-copy">
          <span class="subject-kicker" style="color:rgba(255,253,248,.58)">Baseline progression planning</span>
          <h2>${esc(app.state.planner.semesterName)} · 保底推进</h2>
          <p>先完成保底与课程推进，确保全部知识点在考前覆盖；只有当天仍有余力时，再安排强化和双语加餐。</p>
          <div class="planner-meta">
            <span>${esc(formatDate(dates[0]))} – ${esc(formatDate(dates[6]))}</span>
            <span>${weekLabel}</span>
            <span>考试窗口 ${esc(formatDate(app.state.planner.examWindowStart))} – ${esc(formatDate(app.state.planner.examWindowEnd))}</span>
            <span>上次生成 ${esc(generatedLabel)}</span>
            ${
              coverage
                ? `<span>知识点覆盖 ${coverage.scheduled}/${coverage.total}${coverage.pending ? ` · 待覆盖 ${coverage.pending}` : " · 已全覆盖"}</span>`
                : ""
            }
          </div>
        </div>
        <div class="planner-banner-actions">
          <button class="button button-ghost" type="button" data-action="planner-settings">${icon("calendar-range")} 课表与学期</button>
          <button class="button button-ghost" type="button" data-action="generate-plan">${icon("calendar-days")} 未来七天</button>
          <button class="button" type="button" data-action="generate-exam-plan">${icon("sparkles")} 生成到考前</button>
        </div>
      </section>

      <section class="stats-grid" style="margin-top:16px" aria-label="规划概览">
        <article class="stat-card">
          <div class="stat-label">${icon("calendar-days")} 正式课程</div>
          <div class="stat-value">${totalClasses}<small>时段</small></div>
          <div class="stat-meta">按具体教学周计算，不按固定周课表硬套</div>
        </article>
        <article class="stat-card">
          <div class="stat-label">${icon("clock-3")} 可用学习</div>
          <div class="stat-value">${totalCapacity}<small>分钟</small></div>
          <div class="stat-meta">课程越少，当天可安排时间越多</div>
        </article>
        <article class="stat-card is-dark">
          <div class="stat-label">${icon("list-todo")} 已安排</div>
          <div class="stat-value">${totalMinutes}<small>分钟</small></div>
          <div class="stat-meta">保底 ${laneMinutes.baseline} · 推进 ${laneMinutes.progress} · 加餐 ${laneMinutes.stretch}</div>
        </article>
        <article class="stat-card is-lime">
          <div class="stat-label">${icon("circle-check")} 待确认</div>
          <div class="stat-value">${pendingCount}<small>项</small></div>
          <div class="stat-meta">确认后加入待安排，不会自动完成</div>
        </article>
      </section>

      <div class="section-heading">
        <div>
          <h2>未来七天</h2>
          <p>${app.state.planner.mode === "exam" && coverage ? `完整计划已排至 ${esc(formatDate(coverage.endDate))}；当前展示前七天。执行顺序：保底 → 推进 → 加餐。` : "执行顺序：保底 → 课程推进 → 学有余力加餐。"}</p>
        </div>
        ${
          pendingCount
            ? `<button class="button button-soft button-small" type="button" data-action="accept-all-plan">${icon("plus")} 全部加入待办</button>`
            : ""
        }
      </div>

      ${
        suggestions.length
          ? `<section class="planner-week-grid">${dates.map(renderPlannerDay).join("")}</section>`
          : `<section class="panel">${emptyState(
              "calendar-range",
              "规划还没有生成",
              "先确认学期和课表，再选择生成未来七天或完整的考前计划。",
              `<button class="button button-primary" type="button" data-action="generate-exam-plan">${icon("sparkles")} 生成到考前</button>`
            )}</section>`
      }
    `;
  }

  function renderSubjectCard(subject) {
    const percent = subjectProgress(subject);
    const openTasks = openTasksFor("subject", subject.id);
    const examDays = subject.examDate
      ? Math.max(0, Math.ceil((dateFromKey(subject.examDate) - new Date()) / 86400000))
      : null;
    return `
      <article class="subject-card" data-route="subject" data-id="${esc(subject.id)}" tabindex="0" role="button" aria-label="打开${esc(subject.name)}" style="--subject-color:${esc(subject.color)};--subject-soft:${esc(subject.soft)}">
        <div class="subject-card-top">
          <div>
            <span class="subject-kicker">${subject.category === "language" ? "Language" : "Course"}</span>
            <h3>${esc(subject.name)}</h3>
          </div>
          <span class="subject-icon">${icon(subject.icon)}</span>
        </div>
        <p class="subject-description">${esc(subject.description)}</p>
        <div class="subject-progress">
          <div class="progress-label">
            <span>${subject.category === "language" ? "能力点进度" : "知识掌握进度"}</span>
            <strong>${percent}%</strong>
          </div>
          <div class="progress-track" role="progressbar" aria-label="${esc(subject.name)}进度" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100">
            <div class="progress-fill" style="width:${percent}%;--progress-color:${esc(subject.color)}"></div>
          </div>
        </div>
        <div class="subject-footer">
          <span><strong>${subject.knowledgePoints.length}</strong> 个能力点</span>
          <span>${examDays === null ? `<strong>${openTasks.length}</strong> 项待办` : `距考试 <strong>${examDays}</strong> 天`}</span>
        </div>
      </article>
    `;
  }

  function renderSubjects() {
    const filtered = app.state.subjects.filter((subject) => {
      if (app.subjectFilter === "all") return true;
      return subject.category === app.subjectFilter;
    });
    viewRoot.innerHTML = `
      <div class="page-intro">
        <p>五门课程单独记录知识掌握；英语和日语作为两个独立能力板块，可以随考试阶段调整任务密度。</p>
        <button class="button button-primary" type="button" data-action="new-task">${icon("plus")} 新建学习任务</button>
      </div>
      <div class="filter-row" aria-label="学科筛选">
        <button class="filter-button${app.subjectFilter === "all" ? " is-active" : ""}" type="button" data-action="subject-filter" data-filter="all">全部</button>
        <button class="filter-button${app.subjectFilter === "course" ? " is-active" : ""}" type="button" data-action="subject-filter" data-filter="course">课程</button>
        <button class="filter-button${app.subjectFilter === "language" ? " is-active" : ""}" type="button" data-action="subject-filter" data-filter="language">语言</button>
      </div>
      <section class="subjects-grid">
        ${filtered.map(renderSubjectCard).join("")}
      </section>
    `;
  }

  function knowledgeItemStateFor(itemId) {
    return app.state.knowledgeItemState?.[itemId] || {
      checked: false,
      checkedAt: null,
      note: "",
      updatedAt: null
    };
  }

  function knowledgeItemFiles(itemId) {
    return fileMetadataForOwner("knowledge-item", itemId);
  }

  function knowledgeItemById(itemId) {
    for (const subject of app.state.subjects) {
      for (const point of subject.knowledgePoints || []) {
        const item = (point.children || []).find((child) => child.id === itemId);
        if (item) return item;
      }
    }
    for (const task of app.state.tasks) {
      const item = (task.knowledgeChecklist || []).find(
        (child) => child.id === itemId
      );
      if (item) return item;
    }
    for (const suggestion of app.state.planner.suggestions || []) {
      const item = (suggestion.children || []).find(
        (child) => child.id === itemId
      );
      if (item) return item;
    }
    return null;
  }

  function knowledgeItemSummary(children = []) {
    return children.reduce(
      (summary, child) => {
        const state = knowledgeItemStateFor(child.id);
        if (state.checked) summary.checked += 1;
        if (state.note?.trim() || knowledgeItemFiles(child.id).length) {
          summary.withEvidence += 1;
        }
        return summary;
      },
      { total: children.length, checked: 0, withEvidence: 0 }
    );
  }

  function renderKnowledgeItemRow(child) {
    const state = knowledgeItemStateFor(child.id);
    const files = knowledgeItemFiles(child.id);
    return `
      <li class="knowledge-item-row${state.checked ? " is-checked" : ""}">
        <label class="knowledge-item-check">
          <input
            type="checkbox"
            data-action="toggle-knowledge-item"
            data-id="${esc(child.id)}"
            ${state.checked ? "checked" : ""}
          />
          <span>${icon("check")}</span>
        </label>
        <div class="knowledge-item-copy">
          ${child.code ? `<code>${esc(child.code)}</code>` : ""}
          <span>${esc(child.title)}</span>
          <em class="requirement requirement-${esc(child.requirement)}">${esc(child.requirement)}</em>
        </div>
        <button
          class="knowledge-item-note${state.note?.trim() || files.length ? " has-content" : ""}"
          type="button"
          data-action="knowledge-item-note"
          data-id="${esc(child.id)}"
          aria-label="${esc(child.title)}笔记和图片"
          title="笔记与图片"
        >${icon("notebook-pen")}${state.note?.trim() || files.length ? `<b>${files.length || "·"}</b>` : ""}</button>
      </li>
    `;
  }

  function updateKnowledgeSummaries() {
    document.querySelectorAll(".knowledge-details").forEach((details) => {
      const checkboxes = [...details.querySelectorAll(
        'input[data-action="toggle-knowledge-item"]'
      )];
      const checked = checkboxes.filter((input) => input.checked).length;
      const evidence = details.querySelectorAll(
        ".knowledge-item-note.has-content"
      ).length;
      const summary = details.querySelector("summary span");
      if (summary) {
        summary.textContent = `已学习 ${checked}/${checkboxes.length}${evidence ? ` · 有记录 ${evidence}` : ""}`;
      }
    });
    document.querySelectorAll(".knowledge-checklist-summary").forEach((summary) => {
      const parent = summary.nextElementSibling;
      if (!parent) return;
      const checkboxes = [...parent.querySelectorAll(
        'input[data-action="toggle-knowledge-item"]'
      )];
      const checked = checkboxes.filter((input) => input.checked).length;
      const evidence = parent.querySelectorAll(
        ".knowledge-item-note.has-content"
      ).length;
      summary.innerHTML = `<span>已学习 ${checked}/${checkboxes.length}</span><span>有笔记或图片 ${evidence}</span>`;
    });
  }

  function updateKnowledgeItemChecked(input) {
    const itemId = input.dataset.id;
    if (!knowledgeItemById(itemId)) return;
    const existing = knowledgeItemStateFor(itemId);
    app.state.knowledgeItemState[itemId] = {
      ...existing,
      checked: input.checked,
      checkedAt: input.checked
        ? existing.checkedAt || new Date().toISOString()
        : null,
      updatedAt: new Date().toISOString()
    };
    input.closest(".knowledge-item-row")?.classList.toggle(
      "is-checked",
      input.checked
    );
    saveState();
    updateKnowledgeSummaries();
  }

  function knowledgeRow(subject, point) {
    const children = point.children || [];
    const itemSummary = knowledgeItemSummary(children);
    return `
      <div class="knowledge-item">
        <div class="knowledge-row">
          <div class="knowledge-copy">
            <strong>${esc(point.title)}</strong>
            <span>${esc(point.chapter || "未分组")} · ${taskSizeLabel(point.size, point.estimatedMinutes)} ${Number(point.estimatedMinutes) || 40} 分钟</span>
          </div>
          <select class="status-select" data-action="update-kp" data-subject="${esc(subject.id)}" data-id="${esc(point.id)}" aria-label="${esc(point.title)}状态">
            ${Object.entries(STATUS_META)
              .map(
                ([value, meta]) =>
                  `<option value="${value}" ${point.status === value ? "selected" : ""}>${meta.label}</option>`
              )
              .join("")}
          </select>
          <button class="mini-icon-button" type="button" data-action="delete-kp" data-subject="${esc(subject.id)}" data-id="${esc(point.id)}" aria-label="删除知识点">${icon("trash-2")}</button>
        </div>
        ${
          children.length
            ? `<details class="knowledge-details">
                <summary>展开 ${children.length} 个知识点要求
                  <span>已学习 ${itemSummary.checked}/${itemSummary.total}${itemSummary.withEvidence ? ` · 有记录 ${itemSummary.withEvidence}` : ""}</span>
                </summary>
                <ul>${children.map(renderKnowledgeItemRow).join("")}</ul>
              </details>`
            : ""
        }
      </div>
    `;
  }

  function renderSubjectDetail(subject) {
    const percent = subjectProgress(subject);
    const tasks = app.state.tasks
      .filter((task) => task.ownerType === "subject" && task.ownerId === subject.id)
      .sort((a, b) => {
        if (a.status === "done" && b.status !== "done") return 1;
        if (a.status !== "done" && b.status === "done") return -1;
        return String(a.dueDate).localeCompare(String(b.dueDate));
      });
    const openTasks = tasks.filter((task) => task.status !== "done");
    const completed = tasks.filter((task) => task.status === "done").length;
    const logs = logsFor("subject", subject.id);
    const languageTasks =
      subject.category === "language"
        ? (app.state.languagePlan?.tasks || []).filter(
            (task) => task.subjectId === subject.id
          )
        : [];
    const examDays = subject.examDate
      ? Math.max(0, Math.ceil((dateFromKey(subject.examDate) - new Date()) / 86400000))
      : null;
    const circumference = 339.29;
    const offset = circumference - (percent / 100) * circumference;

    viewRoot.innerHTML = `
      <button class="back-button" type="button" data-nav="subjects">${icon("chevron-left")} 返回学科</button>
      <section class="detail-hero">
        <div class="detail-hero-copy">
          <span class="subject-kicker" style="color:rgba(255,253,248,.58)">${subject.category === "language" ? "Language" : "Course"}</span>
          <h2>${esc(subject.name)}</h2>
          <p>${esc(subject.description)}</p>
          <span class="subject-chip on-dark" style="--subject-color:${esc(subject.color)}">${esc(subject.subtitle)}</span>
        </div>
        <div class="hero-progress" aria-label="知识进度 ${percent}%">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle class="ring-bg" cx="60" cy="60" r="54"></circle>
            <circle class="ring-value" cx="60" cy="60" r="54" style="stroke-dashoffset:${offset}"></circle>
          </svg>
          <strong>${percent}%</strong>
          <span>${subject.category === "language" ? "能力点进度" : "知识掌握"}</span>
        </div>
      </section>

      <div class="detail-grid">
        <div style="display:grid;gap:16px">
          ${subject.category === "language" ? renderLanguagePerformancePanel(subject) : ""}
          ${subject.id === "japanese" ? renderJapaneseGrammarPanel() : ""}
          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>知识点与能力点</h2>
                <p>完成任务只代表做过，状态需要你来判断。</p>
              </div>
              <button class="button button-soft button-small" type="button" data-action="add-kp" data-id="${esc(subject.id)}">${icon("plus")} 添加</button>
            </header>
            <div class="panel-body">
              ${
                subject.knowledgePoints.length
                  ? `<div class="knowledge-list">${subject.knowledgePoints.map((point) => knowledgeRow(subject, point)).join("")}</div>`
                  : emptyState("book-open", "还没有知识点", "从当前正在学的章节开始，一次添加一个。")
              }
            </div>
          </article>

          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>相关任务</h2>
                <p>${openTasks.length} 项待办 · ${completed} 项已完成</p>
              </div>
              <button class="button button-small" type="button" data-action="new-task" data-owner="subject:${esc(subject.id)}">${icon("plus")} 新任务</button>
            </header>
            <div class="panel-body" style="padding-top:18px">
              ${renderTaskList(tasks, "list-todo")}
            </div>
          </article>
        </div>

        <aside style="display:grid;gap:16px">
          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>学习状态</h2>
                <p>不与别人比较，只确认自己的节奏。</p>
              </div>
            </header>
            <div class="panel-body">
              <div class="detail-stats">
                <div class="detail-stat"><span>知识点</span><strong>${subject.knowledgePoints.length}</strong></div>
                <div class="detail-stat"><span>已掌握</span><strong>${subject.knowledgePoints.filter((point) => point.status === "mastered").length}</strong></div>
                <div class="detail-stat"><span>学习记录</span><strong>${logs.length}</strong></div>
                ${
                  examDays === null
                    ? ""
                    : `<div class="detail-stat"><span>距考试</span><strong>${examDays} 天</strong></div>`
                }
              </div>
              ${
                subject.category === "language"
                  ? `<div class="language-routine">
                      <p class="eyebrow" style="margin:18px 0 0">${esc(app.state.languagePlan?.phaseName || "当前阶段")}</p>
                      <div class="language-plan-list">
                        ${languageTasks
                          .map(
                            (task) => `
                              <div class="language-plan-item">
                                <div>
                                  <strong><code>${esc(task.id)}</code> ${esc(task.name)}</strong>
                                  <span>${esc(task.section)} · ${esc(task.tier)} · ${esc(task.cadence)}</span>
                                </div>
                                <span class="tiny-badge">${task.minutes} 分钟</span>
                                <p>${esc(task.target)}</p>
                                <small>完成物：${esc(task.evidence)}</small>
                              </div>
                            `
                          )
                          .join("")}
                      </div>
                      <button class="button button-soft button-small" type="button" data-action="new-task" data-owner="subject:${esc(subject.id)}" style="margin-top:8px">${icon("plus")} 添加进阶任务</button>
                    </div>`
                  : ""
              }
            </div>
          </article>

          ${subject.id === "japanese" ? renderLanguageRewardPanel() : ""}

          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>最近记录</h2>
                <p>回看学过什么，而不只是完成了多少。</p>
              </div>
            </header>
            <div class="panel-body">
              ${
                logs.length
                  ? `<div class="worklog-list">${logs
                      .slice(0, 3)
                      .map(
                        (log) => `
                          <div class="worklog-row">
                            <div class="worklog-date">${esc(formatShortDate(log.createdAt.slice(0, 10)))}</div>
                            <div class="worklog-copy">
                              <p>${esc(log.summary)}</p>
                              <span>${esc(log.title)}</span>
                            </div>
                          </div>
                        `
                      )
                      .join("")}</div>`
                  : `<p class="muted" style="font-size:.74rem;margin:0">完成任务后，学习记录会出现在这里。</p>`
              }
            </div>
          </article>
        </aside>
      </div>
    `;
  }

  function projectNextTask(project) {
    return openTasksFor("project", project.id)[0] || null;
  }

  function renderProjectCard(project) {
    const tasks = app.state.tasks.filter(
      (task) => task.ownerType === "project" && task.ownerId === project.id
    );
    const openTask = projectNextTask(project);
    const logCount = logsFor("project", project.id).length;
    const fileCount = fileMetadataForOwner("project", project.id).length;
    const milestones = sortedMilestones(project);
    const doneMilestones = milestones.filter((milestone) => milestone.status === "done").length;
    const milestonePercent = milestoneProgress(project);
    return `
      <article class="project-card${project.featured ? " is-featured" : ""}" data-route="project" data-id="${esc(project.id)}" tabindex="0" role="button" aria-label="打开${esc(project.name)}">
        <div class="project-card-top">
          <div>
            <span class="project-kicker">Project</span>
            <h3>${esc(project.name)}</h3>
          </div>
          <span class="project-icon">${icon(project.icon)}</span>
        </div>
        <p class="project-description">${esc(project.description)}</p>
        <div style="position:relative;z-index:1;margin-top:18px">
          <div class="progress-label">
            <span>里程碑进度</span>
            <strong>${doneMilestones} / ${milestones.length}</strong>
          </div>
          <div class="progress-track" role="progressbar" aria-label="${esc(project.name)}里程碑进度" aria-valuenow="${milestonePercent}" aria-valuemin="0" aria-valuemax="100">
            <div class="progress-fill" style="width:${milestonePercent}%;--progress-color:${project.featured ? "var(--lime)" : esc(project.color)}"></div>
          </div>
          <p style="margin:10px 0 0;font-size:.75rem">下一步：${esc(openTask?.title || "补一条项目待办")}</p>
        </div>
        <div class="project-footer">
          <span><strong>${logCount}</strong> 条记录</span>
          <span><strong>${fileCount}</strong> 个文件</span>
        </div>
      </article>
    `;
  }

  function renderProjects() {
    viewRoot.innerHTML = `
      <div class="page-intro">
        <p>项目用里程碑、工作记录、下一步行动和文件共同推进，阶段成果不再只留在记忆里。</p>
        <button class="button button-primary" type="button" data-action="new-task">${icon("plus")} 新建项目待办</button>
      </div>
      <section class="projects-grid">
        ${app.state.projects.map(renderProjectCard).join("")}
      </section>
    `;
  }

  function renderMilestoneTimeline(project) {
    const milestones = sortedMilestones(project);
    if (!milestones.length) {
      return emptyState(
        "flag",
        "还没有项目里程碑",
        "先添加一个具体交付物或阶段节点，让项目不只剩零散待办。",
        `<button class="button button-soft button-small" type="button" data-action="add-milestone" data-id="${esc(project.id)}">${icon("plus")} 添加里程碑</button>`
      );
    }
    return `
      <div class="milestone-summary">
        <div>
          <strong>${milestones.filter((milestone) => milestone.status === "done").length} 个已完成 · ${milestones.filter((milestone) => milestone.status !== "done").length} 个待推进</strong>
          <span>里程碑用于标记阶段交付物，普通行动继续放在项目待办里。</span>
        </div>
        <span class="milestone-summary-value">${milestoneProgress(project)}%</span>
      </div>
      <div class="progress-track" role="progressbar" aria-label="${esc(project.name)}里程碑进度" aria-valuenow="${milestoneProgress(project)}" aria-valuemin="0" aria-valuemax="100" style="margin-bottom:13px">
        <div class="progress-fill" style="width:${milestoneProgress(project)}%;--progress-color:${esc(project.color)}"></div>
      </div>
      <div class="milestone-timeline">
        ${milestones
          .map((milestone) => {
            const done = milestone.status === "done";
            const linkedFiles = filesForIds(milestone.fileIds || []);
            return `
              <div class="milestone-row${done ? " is-done" : ""}">
                <button class="milestone-dot" type="button" data-action="toggle-milestone" data-project="${esc(project.id)}" data-id="${esc(milestone.id)}" aria-label="${done ? "标记未完成" : "标记完成"}：${esc(milestone.title)}">
                  ${icon("check")}
                </button>
                <div class="milestone-copy">
                  <p class="milestone-title">${esc(milestone.title)}</p>
                  ${milestone.deliverable ? `<p class="milestone-deliverable">${esc(milestone.deliverable)}</p>` : ""}
                  <div class="milestone-meta">
                    <span class="tiny-badge${!done && isDueTodayOrEarlier(milestone.dueDate) ? " warning" : done ? " success" : ""}">${done ? "已完成" : esc(relativeDate(milestone.dueDate))}</span>
                    <span>截止 ${esc(formatDate(milestone.dueDate))}</span>
                    ${linkedFiles.length ? `<span>· ${linkedFiles.length} 个关联文件</span>` : ""}
                  </div>
                  ${linkedFiles.length ? `<div style="margin-top:9px">${renderFileList(linkedFiles, { deletable: false })}</div>` : ""}
                </div>
                <div class="milestone-actions">
                  <button class="mini-icon-button" type="button" data-action="link-milestone-files" data-project="${esc(project.id)}" data-id="${esc(milestone.id)}" aria-label="关联项目文件" data-tooltip="关联文件">${icon("paperclip")}</button>
                  <button class="mini-icon-button" type="button" data-action="delete-milestone" data-project="${esc(project.id)}" data-id="${esc(milestone.id)}" aria-label="删除里程碑">${icon("trash-2")}</button>
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function renderWorklogs(logs, limit = 8) {
    if (!logs.length) {
      return `<p class="muted" style="font-size:.74rem;margin:0">还没有工作记录。完成一次讨论或推进后，把结果留在这里。</p>`;
    }
    return `
      <div class="worklog-list">
        ${logs
          .slice(0, limit)
          .map(
            (log) => `
              <div class="worklog-row">
                <div class="worklog-date">${esc(formatShortDate(log.createdAt.slice(0, 10)))}</div>
                <div class="worklog-copy">
                  <p>${esc(log.summary)}</p>
                  <span>${esc(log.title)}</span>
                </div>
              </div>
            `
          )
          .join("")}
      </div>
    `;
  }

  function isImageFile(file) {
    return /\.(jpg|jpeg|png)$/i.test(file.name) || String(file.mime).startsWith("image/");
  }

  function isTextFile(file) {
    return /\.(md|txt)$/i.test(file.name) || String(file.mime).startsWith("text/");
  }

  function isPdfFile(file) {
    return /\.pdf$/i.test(file.name) || file.mime === "application/pdf";
  }

  function isPreviewableFile(file) {
    return isImageFile(file) || isTextFile(file) || isPdfFile(file);
  }

  function renderFileList(files, options = {}) {
    if (!files.length) {
      return `<p class="muted" style="font-size:.72rem;margin:0">还没有附件。支持 PDF、Office、文本和图片，单文件不超过 50 MB。</p>`;
    }
    return `
      <div class="file-list">
        ${files
          .map((file) => {
            const extension = file.name.split(".").pop()?.toUpperCase() || "FILE";
            return `
              <div class="file-row">
                <span class="file-icon">${icon(isImageFile(file) ? "image" : "file-text")}</span>
                <div class="file-copy">
                  <strong>${esc(file.name)}</strong>
                  <span>${esc(extension)} · ${esc(formatBytes(file.size))} · ${esc(formatShortDate(file.createdAt.slice(0, 10)))}</span>
                </div>
                <div class="file-actions">
                  ${
                    isPreviewableFile(file)
                      ? `<button class="mini-icon-button" type="button" data-action="preview-file" data-id="${esc(file.id)}" aria-label="预览 ${esc(file.name)}">${icon("eye")}</button>`
                      : ""
                  }
                  <button class="mini-icon-button" type="button" data-action="download-file" data-id="${esc(file.id)}" aria-label="下载 ${esc(file.name)}">${icon("download")}</button>
                  ${
                    options.deletable === false
                      ? ""
                      : `<button class="mini-icon-button" type="button" data-action="delete-file" data-id="${esc(file.id)}" aria-label="删除 ${esc(file.name)}">${icon("trash-2")}</button>`
                  }
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  function renderProjectDetail(project) {
    const tasks = app.state.tasks
      .filter((task) => task.ownerType === "project" && task.ownerId === project.id)
      .sort((a, b) => {
        if (a.status === "done" && b.status !== "done") return 1;
        if (a.status !== "done" && b.status === "done") return -1;
        return String(a.dueDate).localeCompare(String(b.dueDate));
      });
    const logs = logsFor("project", project.id);
    const files = fileMetadataForOwner("project", project.id);
    const percent = milestoneProgress(project);
    const circumference = 339.29;
    const offset = circumference - (percent / 100) * circumference;

    viewRoot.innerHTML = `
      <button class="back-button" type="button" data-nav="projects">${icon("chevron-left")} 返回项目</button>
      <section class="detail-hero" style="background:${esc(project.color)}">
        <div class="detail-hero-copy">
          <span class="subject-kicker" style="color:rgba(255,253,248,.58)">Project</span>
          <h2>${esc(project.name)}</h2>
          <p>${esc(project.description)}</p>
          <span class="subject-chip on-dark">${esc(project.subtitle)}</span>
        </div>
        <div class="hero-progress" aria-label="里程碑完成进度 ${percent}%">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle class="ring-bg" cx="60" cy="60" r="54"></circle>
            <circle class="ring-value" cx="60" cy="60" r="54" style="stroke-dashoffset:${offset}"></circle>
          </svg>
          <strong>${percent}%</strong>
          <span>里程碑进度</span>
        </div>
      </section>

      <div class="detail-grid">
        <div style="display:grid;gap:16px">
          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>项目里程碑</h2>
                <p>用具体交付物和截止时间标记阶段成果。</p>
              </div>
              <button class="button button-soft button-small" type="button" data-action="add-milestone" data-id="${esc(project.id)}">${icon("plus")} 新里程碑</button>
            </header>
            <div class="panel-body">
              ${renderMilestoneTimeline(project)}
            </div>
          </article>

          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>工作记录</h2>
                <p>记录今天推进了什么，并在同一次输入里安排下一步。</p>
              </div>
              <button class="button button-primary button-small" type="button" data-action="add-project-log" data-id="${esc(project.id)}">${icon("pen-line")} 写记录</button>
            </header>
            <div class="panel-body">
              ${renderWorklogs(logs)}
            </div>
          </article>

          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>项目待办</h2>
                <p>把讨论结论变成具体行动。</p>
              </div>
              <button class="button button-small" type="button" data-action="new-task" data-owner="project:${esc(project.id)}">${icon("plus")} 新待办</button>
            </header>
            <div class="panel-body" style="padding-top:18px">
              ${renderTaskList(tasks, "list-todo")}
            </div>
          </article>
        </div>

        <aside style="display:grid;gap:16px">
          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>项目文件</h2>
                <p>${files.length} 个文件，真实资料仅保存在本机。</p>
              </div>
            </header>
            <div class="panel-body">
              ${renderFileList(files)}
              <button class="button button-soft button-small" type="button" data-action="upload-project-file" data-id="${esc(project.id)}" style="margin-top:12px">${icon("upload")} 上传文件</button>
            </div>
          </article>

          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>项目状态</h2>
                <p>从行动和输出中读取进展。</p>
              </div>
            </header>
            <div class="panel-body">
              <div class="detail-stats">
                <div class="detail-stat"><span>里程碑</span><strong>${(project.milestones || []).filter((milestone) => milestone.status === "done").length}/${(project.milestones || []).length}</strong></div>
                <div class="detail-stat"><span>已完成任务</span><strong>${tasks.filter((task) => task.status === "done").length}</strong></div>
                <div class="detail-stat"><span>工作记录</span><strong>${logs.length}</strong></div>
                <div class="detail-stat"><span>附件</span><strong>${files.length}</strong></div>
              </div>
            </div>
          </article>
        </aside>
      </div>
    `;
  }

  function renderRecordCard(log) {
    const date = new Date(log.createdAt);
    const files = filesForIds(log.fileIds);
    const owner = taskOwner(log);
    return `
      <article class="record-card" data-record-card data-search="${esc(`${log.title} ${log.summary} ${owner?.name || ""}`.toLowerCase())}">
        <div class="record-date-block">
          <strong>${String(date.getDate()).padStart(2, "0")}</strong>
          <span>${date.getMonth() + 1}月 · ${new Intl.DateTimeFormat("zh-CN", { weekday: "short" }).format(date)}</span>
        </div>
        <div class="record-main">
          <div class="record-head">
            <div>
              <h3>${esc(log.title)}</h3>
              <span class="subject-chip" style="--subject-color:${esc(owner?.color || "#254b3d")};background:${esc(owner?.soft || "#dce8dc")}">${esc(owner?.name || "未分类")}</span>
            </div>
            <span class="tiny-badge success">+${log.xp || 20} XP</span>
          </div>
          <p class="record-summary">${esc(log.summary)}</p>
          <div class="record-foot">
            <span>${new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(date)}</span>
            ${files.length ? `<span>· ${files.length} 个附件</span>` : ""}
          </div>
          ${files.length ? `<div style="margin-top:12px">${renderFileList(files, { deletable: false })}</div>` : ""}
        </div>
      </article>
    `;
  }

  function renderJournalCard(entry) {
    const dateKey = entry.eventDate || entry.createdAt.slice(0, 10);
    const initialFiles = filesForIds(entry.fileIds || []);
    return `
      <article class="journal-card">
        <header class="journal-card-head">
          <div>
            <div class="journal-card-meta">
              <span>${esc(formatDate(dateKey, true))}</span>
              <span class="tiny-badge">${entry.kind === "activity" ? (entry.status === "planned" ? "未来活动" : "已发生活动") : "日记"}</span>
              ${entry.xpCategory ? `<span class="tiny-badge success">+${entry.xpAwarded || 0} ${esc(XP_CATEGORY_META[entry.xpCategory]?.label || "")} XP</span>` : ""}
            </div>
            <h3>${esc(entry.title)}</h3>
          </div>
          <button class="button button-soft button-small" type="button" data-action="journal-update" data-id="${esc(entry.id)}">${icon("pen-line")} 补记</button>
        </header>
        <p class="journal-body">${esc(entry.body)}</p>
        ${
          entry.tags?.length
            ? `<div class="journal-tags">${entry.tags
                .map((tag) => `<span>#${esc(tag)}</span>`)
                .join("")}</div>`
            : ""
        }
        ${
          initialFiles.length
            ? `<div class="journal-files">${renderFileList(initialFiles, { deletable: false })}</div>`
            : ""
        }
        ${
          entry.updates?.length
            ? `<div class="journal-updates">
                ${entry.updates
                  .map((update) => {
                    const files = filesForIds(update.fileIds || []);
                    return `
                      <section>
                        <span>${esc(new Date(update.createdAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }))}</span>
                        <p>${esc(update.body)}</p>
                        ${files.length ? renderFileList(files, { deletable: false }) : ""}
                      </section>
                    `;
                  })
                  .join("")}
              </div>`
            : ""
        }
        <div class="journal-card-foot">
          <span>${entry.startTime ? `${esc(entry.startTime)} · ` : ""}${entry.eventDate ? "活动时间" : "记录于"} ${esc(formatShortDate(dateKey))}</span>
          <button class="text-button" type="button" data-action="delete-journal" data-id="${esc(entry.id)}">${icon("trash-2")} 删除</button>
        </div>
      </article>
    `;
  }

  function renderRecords() {
    const logs = [...app.state.logs].sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    );
    const filtered = logs.filter((log) => {
      const ownerMatches =
        app.recordFilter === "all" ||
        (app.recordFilter === "course" &&
          log.ownerType === "subject" &&
          subjectById(log.ownerId)?.category === "course") ||
        (app.recordFilter === "language" &&
          log.ownerType === "subject" &&
          subjectById(log.ownerId)?.category === "language") ||
        (app.recordFilter === "project" && log.ownerType === "project");
      const query = app.recordQuery.trim().toLowerCase();
      const queryMatches =
        !query ||
        `${log.title} ${log.summary} ${taskOwner(log)?.name || ""}`.toLowerCase().includes(query);
      return ownerMatches && queryMatches;
    });

    const journalEntries = [...app.state.journalEntries].sort(
      (a, b) =>
        new Date(b.eventDate || b.createdAt) - new Date(a.eventDate || a.createdAt)
    );
    const allJournalTags = [
      ...new Set([
        ...JOURNAL_TAGS,
        ...journalEntries.flatMap((entry) => entry.tags || [])
      ])
    ];
    const filteredJournal = journalEntries.filter((entry) => {
      const query = app.journalQuery.trim().toLowerCase();
      const haystack = `${entry.title} ${entry.body} ${(entry.tags || []).join(" ")} ${(entry.updates || []).map((item) => item.body).join(" ")}`.toLowerCase();
      const queryMatches = !query || haystack.includes(query);
      const tagMatches =
        app.journalTag === "all" || (entry.tags || []).includes(app.journalTag);
      return queryMatches && tagMatches;
    });

    if (app.recordTab === "journal") {
      viewRoot.innerHTML = `
        <div class="page-intro">
          <p>自由记录经历、想法和不同时间的感悟；不提供提示，也不自动生成待办。</p>
          <button class="button button-primary" type="button" data-action="open-journal-entry">${icon("pen-line")} 记一笔</button>
        </div>
        <div class="record-tabs" role="tablist" aria-label="记录类型">
          <button class="record-tab" type="button" data-action="record-tab" data-tab="learning" role="tab" aria-selected="false">学习记录</button>
          <button class="record-tab is-active" type="button" data-action="record-tab" data-tab="journal" role="tab" aria-selected="true">快记 <span>${journalEntries.length}</span></button>
        </div>
        <div class="journal-toolbar">
          <div class="search-box">
            ${icon("search")}
            <input id="journal-search" type="search" value="${esc(app.journalQuery)}" placeholder="搜索正文、标签或补记" aria-label="搜索快记" />
          </div>
          <div class="journal-export-actions">
            <button class="button button-small" type="button" data-action="export-journal">${icon("download")} 导出 Markdown</button>
            <button class="button button-small" type="button" data-action="export-journal-json" title="包含文字、标签、补记和附件元数据，不包含附件文件本体">${icon("download")} 导出 JSON</button>
          </div>
        </div>
        <div class="filter-row" aria-label="快记标签筛选">
          <button class="filter-button${app.journalTag === "all" ? " is-active" : ""}" type="button" data-action="journal-tag-filter" data-tag="all">全部</button>
          ${allJournalTags
            .map(
              (tag) =>
                `<button class="filter-button${app.journalTag === tag ? " is-active" : ""}" type="button" data-action="journal-tag-filter" data-tag="${esc(tag)}">#${esc(tag)}</button>`
            )
            .join("")}
        </div>
        <section class="journal-list">
          ${
            filteredJournal.length
              ? filteredJournal.map(renderJournalCard).join("")
              : emptyState(
                  "notebook-pen",
                  app.journalQuery || app.journalTag !== "all" ? "没有匹配的快记" : "还没有快记",
                  app.journalQuery || app.journalTag !== "all"
                    ? "换一个关键词或标签试试。"
                    : "点击“记一笔”，自由记录今天的经历和想法。"
                )
          }
        </section>
      `;
      hydrateStaticIcons();
      return;
    }

    viewRoot.innerHTML = `
      <div class="page-intro">
        <p>每一次打卡都会沉成一条可搜索、可回看、可附带文件的学习记录。</p>
        <div class="search-box">
          ${icon("search")}
          <input id="record-search" type="search" value="${esc(app.recordQuery)}" placeholder="搜索任务、总结或学科" aria-label="搜索学习记录" />
        </div>
      </div>
      <div class="record-tabs" role="tablist" aria-label="记录类型">
        <button class="record-tab is-active" type="button" data-action="record-tab" data-tab="learning" role="tab" aria-selected="true">学习记录</button>
        <button class="record-tab" type="button" data-action="record-tab" data-tab="journal" role="tab" aria-selected="false">快记 <span>${journalEntries.length}</span></button>
      </div>
      <div class="filter-row" aria-label="记录筛选">
        <button class="filter-button${app.recordFilter === "all" ? " is-active" : ""}" type="button" data-action="record-filter" data-filter="all">全部</button>
        <button class="filter-button${app.recordFilter === "course" ? " is-active" : ""}" type="button" data-action="record-filter" data-filter="course">课程</button>
        <button class="filter-button${app.recordFilter === "language" ? " is-active" : ""}" type="button" data-action="record-filter" data-filter="language">语言</button>
        <button class="filter-button${app.recordFilter === "project" ? " is-active" : ""}" type="button" data-action="record-filter" data-filter="project">项目</button>
      </div>
      <section class="record-list">
        ${
          filtered.length
            ? filtered.map(renderRecordCard).join("")
            : emptyState(
                "notebook-pen",
                app.recordQuery ? "没有匹配的记录" : "还没有学习记录",
                app.recordQuery ? "换一个关键词试试。" : "完成任务或写一条项目记录后，素材会在这里出现。"
              )
        }
      </section>
    `;
  }

  function renderAchievement(earned, iconName, title, copy) {
    return `
      <div class="achievement${earned ? " is-earned" : ""}">
        <span class="achievement-mark">${icon(iconName)}</span>
        <div>
          <strong>${esc(title)}</strong>
          <span>${esc(copy)}</span>
        </div>
      </div>
    `;
  }

  function renderGrowth() {
    const level = levelInfo();
    const completed = doneTaskCount();
    const logs = app.state.logs.length;
    const mastered = masterCount();
    const fileCount = app.state.attachments.length;
    const journalCount = app.state.journalEntries.length;
    const plantHeight = Math.min(205, 104 + level.level * 22);
    const plantStage = Math.min(6, Math.max(1, level.level));
    const plantStageName = PLANT_STAGE_NAMES[plantStage - 1];
    const recentLogs = [...app.state.logs]
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
      .slice(0, 4);

    viewRoot.innerHTML = `
      <section class="growth-hero">
        <div class="growth-copy">
          <span class="subject-kicker" style="color:rgba(255,253,248,.58)">Progress, without punishment</span>
          <h2>${esc(level.name)}</h2>
          <p>不是断签倒计时，而是你真正留下的任务、记录和知识变化。错过一天不会清空已经长出的枝叶。</p>
          <span class="tiny-badge success">${icon("sprout")} 植物阶段 ${plantStage} · ${esc(plantStageName)}</span>
          <div class="xp-row">
            <div class="xp-badge">Lv.${level.level}</div>
            <div class="xp-copy">
              <strong><span>累计 ${level.total} XP</span><span>${level.current} / ${level.next}</span></strong>
              <div class="xp-track" role="progressbar" aria-label="等级经验" aria-valuenow="${level.percent}" aria-valuemin="0" aria-valuemax="100">
                <div class="xp-fill" style="width:${level.percent}%"></div>
              </div>
            </div>
          </div>
        </div>
        <div class="garden-stage" aria-label="成长植物等级 ${level.level}，阶段 ${plantStage} ${esc(plantStageName)}">
          <div class="garden-ground"></div>
          <div class="plant" data-stage="${plantStage}" style="--plant-height:${plantHeight}px">
            <div class="plant-stem"></div>
            <span class="leaf leaf-one"></span>
            <span class="leaf leaf-two"></span>
            <span class="leaf leaf-three"></span>
            <span class="plant-bud"></span>
            <span class="plant-flower"></span>
          </div>
        </div>
      </section>

      <section class="growth-stats">
        <article class="stat-card"><div class="stat-label">${icon("circle-check")} 已完成任务</div><div class="stat-value">${completed}<small>项</small></div><div class="stat-meta">每一次行动都留下了日期</div></article>
        <article class="stat-card"><div class="stat-label">${icon("notebook-pen")} 学习记录</div><div class="stat-value">${logs}<small>条</small></div><div class="stat-meta">包含总结和附件关联</div></article>
        <article class="stat-card"><div class="stat-label">${icon("book-open")} 已掌握</div><div class="stat-value">${mastered}<small>个</small></div><div class="stat-meta">由你主动标记的知识状态</div></article>
      </section>

      <div class="dashboard-grid" style="margin-top:16px">
        <div class="dashboard-main">
          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>成长里程碑</h2>
                <p>用累计成果反馈，而不是用失连续惩罚。</p>
              </div>
            </header>
            <div class="panel-body">
              <div class="achievement-grid">
                ${renderAchievement(logs > 0, "leaf", "第一片叶子", "写下第一条学习记录")}
                ${renderAchievement(journalCount > 0, "pen-line", "留住一瞬", "写下第一条快记")}
                ${renderAchievement(completed >= 5, "circle-check", "行动成串", "完成 5 项任务")}
                ${renderAchievement(logs >= 10, "notebook-pen", "学习有迹", "累计 10 条记录")}
                ${renderAchievement(mastered >= 5, "award", "知识开花", "掌握 5 个知识点")}
              </div>
            </div>
          </article>

          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>最近积累</h2>
                <p>成长来自真实发生的学习，而不是空泛分数。</p>
              </div>
            </header>
            <div class="panel-body">
              ${renderWorklogs(recentLogs, 4)}
            </div>
          </article>
        </div>
        <aside class="dashboard-side">
          <article class="panel">
            <header class="panel-header">
              <div>
                <h2>二级成长</h2>
                <p>不同领域独立积累，再按权重汇入一级 XP。</p>
              </div>
              <button class="text-button" type="button" data-action="xp-weights">调整权重</button>
            </header>
            <div class="panel-body">
              <div class="xp-category-list">
                ${Object.entries(XP_CATEGORY_META)
                  .map(([category, meta]) => {
                    const raw = Number(app.state.xpCategories[category] || 0);
                    const weight = Number(app.state.xpWeights[category] ?? 1);
                    const contribution = Math.round(raw * weight);
                    const maxRaw = Math.max(
                      1,
                      ...Object.values(app.state.xpCategories).map(Number)
                    );
                    return `
                      <div class="xp-category-item">
                        <div>
                          <strong>${esc(meta.label)}</strong>
                          <span>${raw} 二级 XP × ${weight} = ${contribution}</span>
                        </div>
                        <div class="progress-track">
                          <div class="progress-fill" style="width:${Math.min(100, Math.round(raw / maxRaw * 100))}%;--progress-color:${esc(meta.color)}"></div>
                        </div>
                      </div>
                    `;
                  })
                  .join("")}
              </div>
            </div>
          </article>

          <article class="panel">
            <header class="panel-header"><div><h2>资料沉淀</h2><p>附件统一保存在本机，并随备份导出。</p></div></header>
            <div class="panel-body">
              <div class="detail-stats">
                <div class="detail-stat"><span>文件总数</span><strong>${fileCount}</strong></div>
                <div class="detail-stat"><span>涉及项目</span><strong>${new Set(app.state.attachments.filter((file) => file.ownerType === "project").map((file) => file.ownerId)).size}</strong></div>
              </div>
              <button class="button button-soft button-small" type="button" data-action="open-settings" style="margin-top:14px">${icon("database-backup")} 备份与恢复</button>
            </div>
          </article>
        </aside>
      </div>
    `;
  }

  function extensionOf(name) {
    const parts = String(name).split(".");
    return parts.length > 1 ? parts.pop().toLowerCase() : "";
  }

  async function addAttachments(fileList, ownerType, ownerId) {
    const files = Array.from(fileList || []);
    const accepted = [];
    for (const file of files) {
      const extension = extensionOf(file.name);
      if (!ALLOWED_EXTENSIONS.has(extension)) {
        showToast(`已跳过不支持的文件：${file.name}`, "error");
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        showToast(`已跳过超过 50 MB 的文件：${file.name}`, "error");
        continue;
      }
      const id = uid("file");
      const metadata = {
        id,
        name: file.name,
        size: file.size,
        mime: file.type || "application/octet-stream",
        ownerType,
        ownerId,
        createdAt: new Date().toISOString()
      };
      const fileBuffer = await file.arrayBuffer();
      await putFileBlob(id, new Blob([fileBuffer], { type: file.type || "application/octet-stream" }));
      app.state.attachments.push(metadata);
      accepted.push(metadata);
    }
    return accepted;
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function dataUrlToBlob(dataUrl) {
    const response = await fetch(dataUrl);
    return response.blob();
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function openModal({ eyebrow = "", title, body }) {
    modalEyebrow.textContent = eyebrow;
    modalTitle.textContent = title;
    modalBody.innerHTML = body;
    modalLayer.classList.add("is-open");
    modalLayer.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    window.setTimeout(() => {
      const focusTarget = modalBody.querySelector(
        "input:not([type=hidden]), textarea, select, button"
      );
      focusTarget?.focus();
    }, 30);
  }

  function closeModal() {
    modalLayer.classList.remove("is-open");
    modalLayer.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    if (app.activeFileUrl) {
      URL.revokeObjectURL(app.activeFileUrl);
      app.activeFileUrl = null;
    }
    window.setTimeout(() => {
      if (!modalLayer.classList.contains("is-open")) modalBody.innerHTML = "";
    }, 190);
    app.activeModal = null;
  }

  function showToast(message, type = "success") {
    const toast = document.createElement("div");
    toast.className = "toast";
    if (type === "error") {
      toast.style.background = "var(--danger)";
    }
    toast.innerHTML = `${icon(type === "error" ? "x" : "circle-check")}<span>${esc(message)}</span>`;
    toastRegion.appendChild(toast);
    window.setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(8px)";
      toast.style.transition = "opacity 180ms ease, transform 180ms ease";
      window.setTimeout(() => toast.remove(), 200);
    }, 3400);
  }

  function ownerOptions(selectedValue = "") {
    const courseOptions = app.state.subjects
      .filter((subject) => subject.category === "course")
      .map(
        (subject) =>
          `<option value="subject:${esc(subject.id)}" ${selectedValue === `subject:${subject.id}` ? "selected" : ""}>${esc(subject.name)}</option>`
      )
      .join("");
    const languageOptions = app.state.subjects
      .filter((subject) => subject.category === "language")
      .map(
        (subject) =>
          `<option value="subject:${esc(subject.id)}" ${selectedValue === `subject:${subject.id}` ? "selected" : ""}>${esc(subject.name)}</option>`
      )
      .join("");
    const projectOptions = app.state.projects
      .map(
        (project) =>
          `<option value="project:${esc(project.id)}" ${selectedValue === `project:${project.id}` ? "selected" : ""}>${esc(project.name)}</option>`
      )
      .join("");
    const generalOption = app.state.subjects
      .filter((subject) => subject.category === "general")
      .map(
        (subject) =>
          `<option value="subject:${esc(subject.id)}" ${selectedValue === `subject:${subject.id}` ? "selected" : ""}>${esc(subject.name)}</option>`
      )
      .join("");
    return `
      <optgroup label="课程">${courseOptions}</optgroup>
      <optgroup label="语言">${languageOptions}</optgroup>
      <optgroup label="项目">${projectOptions}</optgroup>
      ${generalOption ? `<optgroup label="日常">${generalOption}</optgroup>` : ""}
    `;
  }

  function openNewTaskModal(owner = "subject:organic") {
    const validOwner = ownerOptions(owner).includes(`value="${owner}"`) ? owner : "subject:organic";
    openModal({
      eyebrow: "Plan",
      title: "新建学习任务",
      body: `
        <form data-form="new-task">
          <div class="form-grid">
            <label class="form-field full">
              <span>任务内容</span>
              <input name="title" type="text" required maxlength="120" placeholder="例如：整理第 3 章假设检验错题" autocomplete="off" />
            </label>
            <label class="form-field">
              <span>所属板块</span>
              <select name="owner" required>${ownerOptions(validOwner)}</select>
            </label>
            <label class="form-field">
              <span>截止日期</span>
              <input name="dueDate" type="date" required value="${dateWithOffset(1)}" />
            </label>
            <label class="form-field">
              <span>预计时长</span>
              <input name="estimatedMinutes" type="number" min="15" max="240" step="5" value="45" />
            </label>
          </div>
          <p class="field-hint" style="margin:12px 0 0">新任务会先进入“待安排”。每天早上挑选真正适合当天推进的任务。</p>
          <div class="form-actions">
            <span class="form-note">任务完成后再决定知识点的掌握状态。</span>
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("plus")} 创建任务</button>
          </div>
        </form>
      `
    });
  }

  function openCompletionModal(taskId) {
    const task = app.state.tasks.find((item) => item.id === taskId);
    if (!task || task.status === "done") return;
    const subject = task.ownerType === "subject" ? subjectById(task.ownerId) : null;
    const owner = taskOwner(task);
    const kpSection = subject?.knowledgePoints.length
      ? `
        <div class="form-grid" style="margin-top:14px">
          <label class="form-field">
            <span>关联知识点</span>
            <select name="kpId">
              <option value="">不更新知识点</option>
              ${subject.knowledgePoints
                .map(
                  (point) =>
                    `<option value="${esc(point.id)}">${esc(point.chapter)} · ${esc(point.title)}</option>`
                )
                .join("")}
            </select>
          </label>
          <label class="form-field">
            <span>更新后的状态</span>
            <select name="kpStatus">
              ${Object.entries(STATUS_META)
                .map(
                  ([value, meta]) =>
                    `<option value="${value}" ${value === "learning" ? "selected" : ""}>${meta.label}</option>`
                )
                .join("")}
            </select>
          </label>
        </div>
      `
      : "";

    openModal({
      eyebrow: "Check in",
      title: "完成这次学习",
      body: `
        <form data-form="complete-task">
          <input type="hidden" name="taskId" value="${esc(task.id)}" />
          <div class="completion-task">
            <span class="completion-task-mark">${icon("circle-check")}</span>
            <div>
              <strong>${esc(task.title)}</strong>
              <span>${esc(owner?.name || "未分类")} · 截止 ${esc(formatDate(task.dueDate))}</span>
            </div>
          </div>
          <div class="form-grid">
            <label class="form-field full">
              <span>留下一句学习记录</span>
              <textarea name="summary" placeholder="今天具体完成了什么？哪个地方还需要再看？" maxlength="500"></textarea>
            </label>
          </div>
          ${kpSection}
          <div class="form-grid" style="margin-top:14px">
            <label class="form-field">
              <span>下一步任务（可选）</span>
              <input name="nextTitle" type="text" maxlength="120" placeholder="例如：重做错题 4–6" autocomplete="off" />
            </label>
            <label class="form-field">
              <span>下一步截止日期</span>
              <input name="nextDue" type="date" value="${dateWithOffset(2)}" />
            </label>
            <label class="form-field full">
              <span>添加照片或附件（可选）</span>
              <input name="files" type="file" multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.md,.txt,.jpg,.jpeg,.png" />
              <small class="field-hint">图片、PDF 和文本可在站内预览；其他文件下载查看，单个文件不超过 50 MB。</small>
            </label>
          </div>
          <div class="form-actions">
            <span class="form-note">完成将获得 +20 XP，记录会立即进入学习档案。</span>
            <button class="button" type="button" data-action="close-modal">稍后再做</button>
            <button class="button button-primary" type="submit">${icon("check")} 完成并记录</button>
          </div>
        </form>
      `
    });
  }

  function openAddKpModal(subjectId) {
    const subject = subjectById(subjectId);
    if (!subject) return;
    const chapters = [...new Set(subject.knowledgePoints.map((point) => point.chapter))];
    openModal({
      eyebrow: subject.name,
      title: "添加知识点",
      body: `
        <form data-form="add-kp">
          <input type="hidden" name="subjectId" value="${esc(subject.id)}" />
          <div class="form-grid">
            <label class="form-field">
              <span>章节或能力板块</span>
              <input name="chapter" type="text" list="chapter-list" required maxlength="60" placeholder="例如：第 9 章" autocomplete="off" />
              <datalist id="chapter-list">
                ${chapters.map((chapter) => `<option value="${esc(chapter)}"></option>`).join("")}
              </datalist>
            </label>
            <label class="form-field">
              <span>初始状态</span>
              <select name="status">
                ${Object.entries(STATUS_META)
                  .map(
                    ([value, meta]) =>
                      `<option value="${value}" ${value === "learning" ? "selected" : ""}>${meta.label}</option>`
                  )
                  .join("")}
              </select>
            </label>
            <label class="form-field full">
              <span>知识点名称</span>
              <input name="title" type="text" required maxlength="100" placeholder="例如：羰基亲核加成" autocomplete="off" />
            </label>
          </div>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("plus")} 添加</button>
          </div>
        </form>
      `
    });
  }

  function openKnowledgeItemNoteModal(itemId) {
    const item = knowledgeItemById(itemId);
    if (!item) return;
    const state = knowledgeItemStateFor(item.id);
    const files = knowledgeItemFiles(item.id);
    openModal({
      eyebrow: "Knowledge evidence",
      title: item.title,
      body: `
        <form data-form="knowledge-item-note">
          <input type="hidden" name="itemId" value="${esc(item.id)}" />
          <div class="planner-settings-note" style="margin:0 0 14px">
            ${item.code ? `<code>${esc(item.code)}</code> · ` : ""}
            ${item.requirement} · ${state.checked ? "已学习" : "尚未勾选"}
          </div>
          <label class="form-field">
            <span>文字笔记（可选）</span>
            <textarea name="note" maxlength="3000" class="journal-textarea" placeholder="记录理解、记忆线索、易错点或需要回看的位置。">${esc(state.note || "")}</textarea>
          </label>
          <label class="form-field" style="margin-top:12px">
            <span>学习成果图片（可多张）</span>
            <input name="files" type="file" multiple accept="image/jpeg,image/png" />
          </label>
          ${
            files.length
              ? `<div style="margin-top:14px"><p class="field-label">已保存图片</p>${renderFileList(files)}</div>`
              : `<p class="field-hint" style="margin-top:12px">还没有图片。支持 JPG、PNG，多张图片会与当前知识点关联。</p>`
          }
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存学习记录</button>
          </div>
        </form>
      `
    });
  }

  function openProjectLogModal(projectId) {
    const project = projectById(projectId);
    if (!project) return;
    openModal({
      eyebrow: project.name,
      title: "写一条项目记录",
      body: `
        <form data-form="project-log">
          <input type="hidden" name="projectId" value="${esc(project.id)}" />
          <div class="form-grid">
            <label class="form-field full">
              <span>今天推进了什么？</span>
              <textarea name="summary" required maxlength="600" placeholder="记录讨论结论、完成内容、需要继续确认的问题……"></textarea>
            </label>
            <label class="form-field">
              <span>下一步任务（可选）</span>
              <input name="nextTitle" type="text" maxlength="120" placeholder="例如：补齐竞品价格表" autocomplete="off" />
            </label>
            <label class="form-field">
              <span>下一步截止日期</span>
              <input name="nextDue" type="date" value="${dateWithOffset(2)}" />
            </label>
            <label class="form-field full">
              <span>项目附件（可选）</span>
              <input name="files" type="file" multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.md,.txt,.jpg,.jpeg,.png" />
            </label>
          </div>
          <div class="form-actions">
            <span class="form-note">记录获得 +15 XP；附件只在本地保存。</span>
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存记录</button>
          </div>
        </form>
      `
    });
  }

  function openMilestoneModal(projectId) {
    const project = projectById(projectId);
    if (!project) return;
    openModal({
      eyebrow: project.name,
      title: "添加项目里程碑",
      body: `
        <form data-form="add-milestone">
          <input type="hidden" name="projectId" value="${esc(project.id)}" />
          <div class="form-grid">
            <label class="form-field full">
              <span>阶段名称</span>
              <input name="title" type="text" required maxlength="100" placeholder="例如：完成第一轮访谈" autocomplete="off" />
            </label>
            <label class="form-field full">
              <span>交付物</span>
              <textarea name="deliverable" maxlength="300" placeholder="完成这个里程碑时，应该留下什么具体成果？"></textarea>
            </label>
            <label class="form-field">
              <span>截止日期</span>
              <input name="dueDate" type="date" required value="${dateWithOffset(7)}" />
            </label>
          </div>
          <p class="field-hint" style="margin:12px 0 0">普通行动继续记录在项目待办中；里程碑只标记阶段交付。</p>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("flag")} 添加里程碑</button>
          </div>
        </form>
      `
    });
  }

  function openMilestoneFilesModal(projectId, milestoneId) {
    const project = projectById(projectId);
    const milestone = project?.milestones?.find((item) => item.id === milestoneId);
    if (!project || !milestone) return;
    const files = fileMetadataForOwner("project", project.id);
    openModal({
      eyebrow: project.name,
      title: "关联项目文件",
      body: `
        <form data-form="link-milestone-files">
          <input type="hidden" name="projectId" value="${esc(project.id)}" />
          <input type="hidden" name="milestoneId" value="${esc(milestone.id)}" />
          <p class="field-hint" style="margin:0 0 13px">选择与「${esc(milestone.title)}」相关的项目资料。文件仍保留在项目文件库中。</p>
          ${
            files.length
              ? `<div class="checkbox-list">
                  ${files
                    .map(
                      (file) => `
                        <label class="checkbox-row">
                          <input type="checkbox" name="fileIds" value="${esc(file.id)}" ${(milestone.fileIds || []).includes(file.id) ? "checked" : ""} />
                          <span class="file-icon">${icon(isImageFile(file) ? "image" : "file-text")}</span>
                          <span>${esc(file.name)}</span>
                        </label>
                      `
                    )
                    .join("")}
                </div>`
              : emptyState("folder-open", "还没有项目文件", "先在项目文件库上传资料，再回来关联到里程碑。")
          }
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit" ${files.length ? "" : "disabled"}>${icon("save")} 保存关联</button>
          </div>
        </form>
      `
    });
  }

  function renderKnowledgeChecklist(children) {
    if (!children?.length) {
      return `<p class="muted" style="font-size:.74rem;margin:0">这个任务没有关联知识点清单。</p>`;
    }
    const groups = ["掌握", "理解", "记忆"];
    const summary = knowledgeItemSummary(children);
    return `
      <div class="knowledge-checklist-summary">
        <span>已学习 ${summary.checked}/${summary.total}</span>
        <span>有笔记或图片 ${summary.withEvidence}</span>
      </div>
      <div class="knowledge-checklist">
        ${groups
          .map((requirement) => {
            const items = children.filter((child) => child.requirement === requirement);
            if (!items.length) return "";
            return `
              <section>
                <h3><em class="requirement requirement-${requirement}">${requirement}</em> ${items.length} 个知识点</h3>
                <ul>
                  ${items.map(renderKnowledgeItemRow).join("")}
                </ul>
              </section>
            `;
          })
          .join("")}
      </div>
      <p class="field-hint" style="margin-top:14px">
        掌握：能解释并应用；理解：能复述概念与关系；记忆：能识别结论和关键词。
      </p>
    `;
  }

  function openSuggestionDetails(suggestionId) {
    const suggestion = app.state.planner.suggestions.find(
      (item) => item.id === suggestionId
    );
    if (!suggestion) return;
    openModal({
      eyebrow: suggestion.shortLabel || ownerTypeLabel(suggestion.ownerType),
      title: suggestion.detail || suggestion.title,
      body: `
        <div class="completion-task">
          <span class="completion-task-mark">${icon("book-open")}</span>
          <div>
            <strong>${esc(suggestion.shortLabel || suggestion.title)}</strong>
            <span>${suggestion.minutes} 分钟 · ${esc(suggestion.reason)}</span>
          </div>
        </div>
        ${
          suggestion.completionEvidence
            ? `<p class="planner-settings-note" style="margin:0 0 14px">完成依据：${esc(suggestion.completionEvidence)}</p>`
            : ""
        }
        ${suggestion.children?.length ? renderKnowledgeChecklist(suggestion.children) : ""}
        <div class="form-actions">
          <button class="button" type="button" data-action="close-modal">关闭</button>
          ${
            suggestion.status === "accepted"
              ? `<span class="tiny-badge success">已加入待办</span>`
              : `<button class="button button-primary" type="button" data-action="accept-plan-suggestion" data-id="${esc(suggestion.id)}">${icon("plus")} 加入待办</button>`
          }
        </div>
      `
    });
  }

  function openTaskDetails(taskId) {
    const task = app.state.tasks.find((item) => item.id === taskId);
    if (!task) return;
    openModal({
      eyebrow: taskOwner(task)?.name || "学习任务",
      title: task.title,
      body: `
        <div class="completion-task">
          <span class="completion-task-mark">${icon("book-open")}</span>
          <div>
            <strong>${esc(task.title)}</strong>
            <span>${Number(task.estimatedMinutes) || 45} 分钟 · 截止 ${esc(formatDate(task.dueDate))}</span>
          </div>
        </div>
        ${task.plannerReason ? `<p class="field-hint" style="margin:0 0 14px">${esc(task.plannerReason)}</p>` : ""}
        ${
          task.scheduledDate
            ? `<p class="field-hint" style="margin:0 0 14px">安排时间：${esc(formatDate(task.scheduledDate))}${task.startTime ? ` ${esc(task.startTime)}${task.endTime ? `–${esc(task.endTime)}` : ""}` : " · 全天"}${task.recurrence ? ` · ${task.recurrence.type === "daily" ? "每日重复" : "每周重复"}` : ""}</p>`
            : ""
        }
        ${
          task.completionEvidence
            ? `<p class="planner-settings-note" style="margin:0 0 14px">完成依据：${esc(task.completionEvidence)}</p>`
            : ""
        }
        ${task.knowledgeChecklist?.length ? renderKnowledgeChecklist(task.knowledgeChecklist) : ""}
        <div class="form-actions">
          <button class="button" type="button" data-action="close-modal">关闭</button>
          ${
            task.status !== "done"
              ? `<button class="button button-primary" type="button" data-action="task-complete" data-id="${esc(task.id)}">${icon("check")} 完成并记录</button>`
              : `<span class="tiny-badge success">已完成</span>`
          }
        </div>
      `
    });
  }

  function schedulingConflicts(dateKey, startTime, minutes) {
    if (!startTime || !minutes) return [];
    const start = timeToMinutes(startTime);
    const end = start + Number(minutes);
    const conflicts = scheduleForDate(dateKey)
      .filter((item) => {
        const itemStart = timeToMinutes(item.start);
        const itemEnd = timeToMinutes(item.end);
        return itemStart < end && itemEnd > start;
      })
      .map((item) => `${item.title} ${item.start}–${item.end}`);
    app.state.tasks
      .filter(
        (task) =>
          task.status !== "done" &&
          task.scheduledDate === dateKey &&
          task.startTime
      )
      .forEach((task) => {
        const taskStart = timeToMinutes(task.startTime);
        const taskEnd =
          taskStart + (Number(task.estimatedMinutes) || 40);
        if (taskStart < end && taskEnd > start) {
          conflicts.push(`${task.title} ${task.startTime}`);
        }
      });
    return conflicts;
  }

  function openQuickAddEntry(defaultDate = app.selectedCalendarDate || localDateKey()) {
    openModal({
      eyebrow: "Quick add",
      title: "一句话添加待办",
      body: `
        <form data-form="quick-add-entry">
          <input type="hidden" name="defaultDate" value="${esc(defaultDate)}" />
          <div class="quick-add-form" style="grid-template-columns:minmax(0,1fr) auto">
            <input name="quickText" type="text" required autocomplete="off" placeholder="例如：明天下午三点复习有机化学第16章40分钟" />
            <button class="button button-primary" type="submit">${icon("sparkles")} 识别</button>
          </div>
          <p class="field-hint" style="margin:12px 0 0">系统先解析为结构化任务，再由你确认。未填写日期时默认使用 ${esc(formatDate(defaultDate))}。</p>
        </form>
      `
    });
  }

  function openQuickAddPreview(parsed) {
    const ownerValue = `${parsed.ownerType}:${parsed.ownerId}`;
    const conflicts = schedulingConflicts(
      parsed.dateKey,
      parsed.startTime,
      parsed.minutes
    );
    openModal({
      eyebrow: "解析预览",
      title: "确认这一条待办",
      body: `
        <form data-form="quick-task-confirm">
          <div class="planner-settings-note" style="margin:0 0 16px">
            原始输入：${esc(parsed.original)}
          </div>
          <div class="form-grid">
            <label class="form-field full">
              <span>任务名称</span>
              <input name="title" type="text" required maxlength="140" value="${esc(parsed.title)}" />
            </label>
            <label class="form-field">
              <span>所属板块</span>
              <select name="owner" required>${ownerOptions(ownerValue)}</select>
            </label>
            <label class="form-field">
              <span>任务层级</span>
              <select name="lane">
                <option value="baseline" ${parsed.lane === "baseline" ? "selected" : ""}>保底</option>
                <option value="progress" ${parsed.lane === "progress" ? "selected" : ""}>推进</option>
                <option value="stretch" ${parsed.lane === "stretch" ? "selected" : ""}>加餐</option>
              </select>
            </label>
            <label class="form-field">
              <span>日期</span>
              <input name="date" type="date" required value="${esc(parsed.dateKey)}" />
            </label>
            <label class="form-field">
              <span>开始时间（可选）</span>
              <input name="startTime" type="time" value="${esc(parsed.startTime || "")}" />
            </label>
            <label class="form-field">
              <span>预计时长</span>
              <select name="minutes">
                ${[20, 30, 40, 60, 90]
                  .map(
                    (minutes) =>
                      `<option value="${minutes}" ${Number(parsed.minutes) === minutes ? "selected" : ""}>${minutes} 分钟</option>`
                  )
                  .join("")}
              </select>
            </label>
            <label class="form-field">
              <span>类型</span>
              <select name="intent">
                <option value="scheduled" ${parsed.isDeadline ? "" : "selected"}>计划任务</option>
                <option value="deadline" ${parsed.isDeadline ? "selected" : ""}>截止事项</option>
              </select>
            </label>
            <label class="form-field">
              <span>重复</span>
              <select name="recurrence">
                <option value="none" ${!parsed.recurrenceType ? "selected" : ""}>不重复</option>
                <option value="daily" ${parsed.recurrenceType === "daily" ? "selected" : ""}>每天（生成 14 次）</option>
                <option value="weekly" ${parsed.recurrenceType === "weekly" ? "selected" : ""}>每周（生成 8 次）</option>
              </select>
            </label>
          </div>
          ${
            conflicts.length
              ? `<div class="planner-settings-note" style="margin:14px 0 0;background:var(--coral-soft);color:var(--danger)">时间冲突：${esc(conflicts.join("；"))}。仍可保存，请确认是否调整。</div>`
              : parsed.startTime
                ? `<p class="field-hint" style="margin:12px 0 0">该时间段没有检测到课程或任务冲突。</p>`
                : ""
          }
          <div class="form-actions">
            <span class="form-note">重复任务会按相同标题和时长批量生成。</span>
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("plus")} 确认添加</button>
          </div>
        </form>
      `
    });
  }

  function openJournalEntryModal(defaultDate = localDateKey(), presetType = "auto") {
    openModal({
      eyebrow: "Quick note",
      title: "记一笔",
      body: `
        <form data-form="journal-entry-save">
          <input type="hidden" name="defaultDate" value="${esc(defaultDate)}" />
          <label class="form-field">
            <span>发生了什么，或者此刻在想什么？</span>
            <textarea name="body" required maxlength="3000" class="journal-textarea" placeholder="自由记录，不需要按提示填写。"></textarea>
          </label>
          <div class="journal-tag-picker" aria-label="快捷标签">
            ${JOURNAL_TAGS.map(
              (tag) => `
                <label class="journal-tag-choice">
                  <input type="checkbox" name="tags" value="${esc(tag)}" />
                  <span>#${esc(tag)}</span>
                </label>
              `
            ).join("")}
          </div>
          <label class="form-field" style="margin-top:12px">
            <span>其他标签</span>
            <input name="customTags" type="text" placeholder="用空格或逗号分隔，例如 复盘 收获" autocomplete="off" />
          </label>
          <details class="journal-advanced">
            <summary>活动时间与类型（可选）</summary>
            <div class="form-grid" style="margin-top:12px">
              <label class="form-field">
                <span>记录类型</span>
                <select name="forcedType">
                  <option value="auto" ${presetType === "auto" ? "selected" : ""}>自动识别</option>
                  <option value="diary" ${presetType === "diary" ? "selected" : ""}>纯日记</option>
                  <option value="activity" ${presetType === "activity" ? "selected" : ""}>活动</option>
                </select>
              </label>
              <label class="form-field">
                <span>活动日期</span>
                <input name="eventDate" type="date" value="${presetType === "activity" ? esc(defaultDate) : ""}" />
              </label>
              <label class="form-field full">
                <span>开始时间</span>
                <input name="eventTime" type="time" />
              </label>
            </div>
          </details>
          <label class="form-field" style="margin-top:12px">
            <span>图片或文件（可选）</span>
            <input name="files" type="file" multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.md,.txt,.jpg,.jpeg,.png" />
          </label>
          <p class="journal-save-note">只有选择标签时才获得少量对应维度 XP；不选标签也可以正常保存。</p>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存快记</button>
          </div>
        </form>
      `
    });
  }

  function openJournalUpdateModal(entryId) {
    const entry = app.state.journalEntries.find((item) => item.id === entryId);
    if (!entry) return;
    openModal({
      eyebrow: entry.kind === "activity" ? "活动补记" : "继续记录",
      title: entry.title,
      body: `
        <form data-form="journal-update-save">
          <input type="hidden" name="entryId" value="${esc(entry.id)}" />
          <div class="planner-settings-note" style="margin:0 0 14px">${esc(entry.body)}</div>
          <label class="form-field">
            <span>新的感想或后续经历</span>
            <textarea name="updateBody" required maxlength="3000" class="journal-textarea"></textarea>
          </label>
          <label class="form-field" style="margin-top:12px">
            <span>图片或文件（可选）</span>
            <input name="files" type="file" multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.md,.txt,.jpg,.jpeg,.png" />
          </label>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("plus")} 追加记录</button>
          </div>
        </form>
      `
    });
  }

  function openLanguageVocabularyModal(subjectId) {
    const subject = subjectById(subjectId);
    if (!subject || subject.category !== "language") return;
    openModal({
      eyebrow: "Language input",
      title: `记录${subject.name}词汇`,
      body: `
        <form data-form="language-vocabulary">
          <input type="hidden" name="subjectId" value="${esc(subject.id)}" />
          <div class="form-grid">
            <label class="form-field">
              <span>日期</span>
              <input name="date" type="date" required value="${localDateKey()}" />
            </label>
            <label class="form-field">
              <span>来源</span>
              <input name="source" type="text" maxlength="40" value="${subject.id === "japanese" ? "识日" : "不背单词"}" />
            </label>
            <label class="form-field">
              <span>新学词数</span>
              <input name="newCount" type="number" min="0" max="999" value="0" />
            </label>
            <label class="form-field">
              <span>复习词数</span>
              <input name="reviewCount" type="number" min="0" max="9999" value="0" />
            </label>
            <label class="form-field">
              <span>模糊词数</span>
              <input name="fuzzyCount" type="number" min="0" max="9999" value="0" />
            </label>
            <label class="form-field">
              <span>用时（分钟，可选）</span>
              <input name="minutes" type="number" min="0" max="600" placeholder="例如 20" />
            </label>
            <label class="form-field full">
              <span>备注（可选）</span>
              <input name="note" type="text" maxlength="160" placeholder="例如：随机拼写只得了 2 分" />
            </label>
          </div>
          <p class="field-hint" style="margin:12px 0 0">只记录数量，不保存具体单词。当天可以多次追加。</p>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存词汇记录</button>
          </div>
        </form>
      `
    });
  }

  function openLanguagePracticeModal(subjectId) {
    const subject = subjectById(subjectId);
    if (!subject || subject.category !== "language") return;
    const skills =
      LANGUAGE_PRACTICE_SKILLS[subject.id] ||
      LANGUAGE_PRACTICE_SKILLS.english;
    openModal({
      eyebrow: "Practice input",
      title: `记录${subject.name}练题`,
      body: `
        <form data-form="language-practice">
          <input type="hidden" name="subjectId" value="${esc(subject.id)}" />
          <div class="form-grid">
            <label class="form-field">
              <span>日期</span>
              <input name="date" type="date" required value="${localDateKey()}" />
            </label>
            <label class="form-field">
              <span>题型</span>
              <select name="skill">
                ${skills.map((skill) => `<option value="${esc(skill)}">${esc(skill)}</option>`).join("")}
              </select>
            </label>
            <label class="form-field">
              <span>题数或篇数</span>
              <input name="questionCount" type="number" min="1" max="999" required value="1" />
            </label>
            <label class="form-field">
              <span>正确数（可选）</span>
              <input name="correctCount" type="number" min="0" max="999" placeholder="写作可留空" />
            </label>
            <label class="form-field">
              <span>用时（分钟）</span>
              <input name="minutes" type="number" min="0" max="600" />
            </label>
            <label class="form-field">
              <span>来源</span>
              <input name="source" type="text" maxlength="60" placeholder="例如 JLPT N3 真题" />
            </label>
            <label class="form-field full">
              <span>最需要记住的错因（可选）</span>
              <input name="note" type="text" maxlength="180" placeholder="例如：条件表达混淆、长句信息连接丢失" />
            </label>
          </div>
          <p class="field-hint" style="margin:12px 0 0">一次记录一套题或一篇练习，不需要逐题录入。</p>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存练题记录</button>
          </div>
        </form>
      `
    });
  }

  function openGrammarCompletionModal(entryId) {
    const entry = grammarEntryById(entryId);
    if (!entry) return;
    const note = grammarNoteFor(entry.id);
    openModal({
      eyebrow: "Grammar round",
      title: entry.pattern,
      body: `
        <form data-form="complete-grammar-round">
          <input type="hidden" name="entryId" value="${esc(entry.id)}" />
          <div class="planner-settings-note" style="margin:0 0 14px">
            ${esc(entry.level)} · 第 ${entry.page} 页
            ${entry.category ? ` · ${esc(entry.category)}` : ""}
          </div>
          <label class="form-field">
            <span>这次学习的结果</span>
            <select name="outcome">
              <option value="review">完成本轮，但还需要复习</option>
              <option value="productive">已能独立辨析或造句</option>
            </select>
          </label>
          <label class="form-field" style="margin-top:12px">
            <span>自己写的例句（选择“能产出”时必填）</span>
            <textarea name="example" maxlength="1000" class="journal-textarea" placeholder="不复制教材例句，用自己的场景造一句。">${esc(note.example || "")}</textarea>
          </label>
          <label class="form-field" style="margin-top:12px">
            <span>卡点或本轮备注（可选）</span>
            <textarea name="note" maxlength="500" class="journal-textarea" placeholder="不强制写例句；记录真实的不确定感也可以。"></textarea>
          </label>
          <p class="field-hint" style="margin:12px 0 0">“完成本轮”表示今天推进过，不等于永久掌握。能产出和手动完成是两条独立路径。</p>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("circle-check")} 记录完成</button>
          </div>
        </form>
      `
    });
  }

  function openGrammarNoteModal(entryId, requireExample = false) {
    const entry = grammarEntryById(entryId);
    if (!entry) return;
    const note = grammarNoteFor(entry.id);
    openModal({
      eyebrow: "Grammar notebook",
      title: entry.pattern,
      body: `
        <form data-form="grammar-note-save">
          <input type="hidden" name="entryId" value="${esc(entry.id)}" />
          <div class="planner-settings-note" style="margin:0 0 14px">
            ${esc(entry.level)} · 第 ${entry.page} 页
            ${entry.category ? ` · ${esc(entry.category)}` : ""}
          </div>
          <div class="form-grid">
            <label class="form-field full">
              <span>含义与使用场景</span>
              <textarea name="meaning" maxlength="1000" class="journal-textarea" placeholder="用你自己的话写，不复制教材解释。">${esc(note.meaning || "")}</textarea>
            </label>
            <label class="form-field full">
              <span>接续方式</span>
              <textarea name="connection" maxlength="1000" class="journal-textarea" placeholder="例如：名词 + は + 名词 + です">${esc(note.connection || "")}</textarea>
            </label>
            <label class="form-field full">
              <span>自己的例句${requireExample ? "（必填）" : ""}</span>
              <textarea name="example" maxlength="1000" class="journal-textarea" ${requireExample ? "required" : ""} placeholder="用自己的生活和场景造句。">${esc(note.example || "")}</textarea>
            </label>
            <label class="form-field full">
              <span>易错点或文字错题</span>
              <textarea name="mistakes" maxlength="1500" class="journal-textarea" placeholder="例如：和「が」的焦点区别容易混淆。首版只记文字。">${esc(note.mistakes || "")}</textarea>
            </label>
          </div>
          <p class="field-hint" style="margin:12px 0 0">语法笔记保存在本地，并会进入语法搜索；图片附件暂不加入，避免和刷题软件的错题本重复。</p>
          <div class="form-actions">
            <button class="text-button" type="button" data-action="quick-skip-grammar" data-id="${esc(entry.id)}">快速过，不写笔记</button>
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存语法笔记</button>
          </div>
        </form>
      `
    });
  }

  function openLanguageRewardModal() {
    const reward = app.state.languageRewards?.japanese;
    if (!reward) return;
    openModal({
      eyebrow: "Reward snapshot",
      title: "更新识日积分",
      body: `
        <form data-form="language-reward">
          <div class="form-grid">
            <label class="form-field full">
              <span>目标名称</span>
              <input name="targetName" type="text" required maxlength="80" value="${esc(reward.targetName)}" />
            </label>
            <label class="form-field">
              <span>可用积分</span>
              <input name="availablePoints" type="number" min="0" max="999999" required value="${esc(reward.availablePoints || 0)}" />
            </label>
            <label class="form-field">
              <span>冻结积分</span>
              <input name="lockedPoints" type="number" min="0" max="999999" value="${esc(reward.lockedPoints || 0)}" />
            </label>
            <label class="form-field">
              <span>目标积分</span>
              <input name="targetPoints" type="number" min="1" max="999999" required value="${esc(reward.targetPoints || 1000)}" />
            </label>
            <label class="form-field">
              <span>预计解锁日期</span>
              <input name="unlockDate" type="date" value="${esc(reward.unlockDate || "")}" />
            </label>
            <label class="form-field">
              <span>条件奖励（可选）</span>
              <input name="conditionalBonus" type="number" min="0" max="999999" value="${esc(reward.conditionalBonus || 0)}" />
            </label>
          </div>
          <p class="field-hint" style="margin:12px 0 0">冻结积分和条件奖励不会自动算进可用余额。</p>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存积分快照</button>
          </div>
        </form>
      `
    });
  }

  function exportJournalMarkdown() {
    const entries = [...app.state.journalEntries].sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    );
    const lines = ["# 学迹快记导出", ""];
    entries.forEach((entry) => {
      lines.push(`## ${entry.title}`);
      lines.push("");
      lines.push(`- 时间：${entry.eventDate || entry.createdAt.slice(0, 10)}`);
      lines.push(`- 类型：${entry.kind === "activity" ? "活动" : "日记"}`);
      if (entry.tags.length) {
        lines.push(`- 标签：${entry.tags.map((tag) => `#${tag}`).join(" ")}`);
      }
      lines.push("");
      lines.push(entry.body);
      lines.push("");
      (entry.updates || []).forEach((update) => {
        lines.push(`### 补记 ${new Date(update.createdAt).toLocaleString("zh-CN")}`);
        lines.push("");
        lines.push(update.body);
        lines.push("");
      });
      lines.push("---");
      lines.push("");
    });
    triggerDownload(
      new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" }),
      `xueji-journal-${localDateKey()}.md`
    );
  }

  function exportJournalJson() {
    const entries = [...app.state.journalEntries].sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
    );
    const fileIds = new Set(
      entries.flatMap((entry) => [
        ...(entry.fileIds || []),
        ...(entry.updates || []).flatMap((update) => update.fileIds || [])
      ])
    );
    const payload = {
      format: "xueji-journal-export",
      version: 1,
      exportedAt: new Date().toISOString(),
      includesAttachmentFiles: false,
      xp: {
        categories: { ...app.state.xpCategories },
        weights: { ...app.state.xpWeights },
        overall: app.state.xp
      },
      entries,
      attachmentMetadata: app.state.attachments.filter((file) => fileIds.has(file.id))
    };
    triggerDownload(
      new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json;charset=utf-8"
      }),
      `xueji-journal-${localDateKey()}.json`
    );
  }

  function openPlannerSettingsModal() {
    const planner = app.state.planner;
    openModal({
      eyebrow: "Planner input",
      title: "学期与课表",
      body: `
        <form data-form="planner-settings">
          <div class="form-grid">
            <label class="form-field full">
              <span>学期名称</span>
              <input name="semesterName" type="text" required maxlength="60" value="${esc(planner.semesterName)}" />
            </label>
            <label class="form-field">
              <span>第 1 周周一</span>
              <input name="semesterStartDate" type="date" required value="${esc(planner.semesterStartDate)}" />
            </label>
            <label class="form-field">
              <span>教学周总数</span>
              <input name="totalWeeks" type="number" min="1" max="30" required value="${esc(planner.totalWeeks)}" />
            </label>
            <label class="form-field">
              <span>规划开始日期</span>
              <input name="planningStartDate" type="date" required value="${esc(planner.planningStartDate)}" />
            </label>
            <label class="form-field">
              <span>考试窗口开始</span>
              <input name="examWindowStart" type="date" required value="${esc(planner.examWindowStart)}" />
            </label>
            <label class="form-field full">
              <span>考试窗口结束</span>
              <input name="examWindowEnd" type="date" required value="${esc(planner.examWindowEnd)}" />
            </label>
            <label class="form-field full">
              <span>课表与周次</span>
              <textarea name="scheduleText" class="schedule-input" placeholder="周一 | 10:15 | 11:55 | 课程名称 | 1–16周">${esc(scheduleRulesToText())}</textarea>
              <small class="field-hint">每行格式：星期 | 开始 | 结束 | 课程 | 周次。支持 1–16周、第1、2周、单周、双周和 5–7、9–12周。</small>
            </label>
            <div class="form-field full">
              <span>考试权重</span>
              <div class="exam-weight-grid">
                ${app.state.subjects
                  .filter((subject) => subject.examWeight)
                  .map(
                    (subject) => `
                      <label class="routine-pill">
                        <span>${esc(subject.name)}</span>
                        <select name="weight_${esc(subject.id)}" class="status-select" aria-label="${esc(subject.name)}考试权重">
                          ${Object.entries(EXAM_WEIGHTS)
                            .map(
                              ([value, meta]) =>
                                `<option value="${value}" ${subject.examWeight === value ? "selected" : ""}>${meta.label}</option>`
                            )
                            .join("")}
                        </select>
                      </label>
                    `
                  )
                  .join("")}
              </div>
            </div>
          </div>
          <p class="planner-settings-note" style="margin:14px 0 0">
            期末月学习额度按当天课程时段数计算：0 节 360 分钟（精力充足可自行加到 480），1 节 300 分钟，2 节 240 分钟，3 节 180 分钟，4 节及以上 120 分钟。修改课表会清除尚未加入待办的旧建议。
          </p>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存设置</button>
          </div>
        </form>
      `
    });
  }

  function acceptPlannerSuggestion(suggestionId, saveAfter = true) {
    const suggestion = app.state.planner.suggestions.find(
      (item) => item.id === suggestionId
    );
    if (!suggestion || suggestion.status === "accepted") return false;
    let task = null;
    if (suggestion.sourceType === "task") {
      task = app.state.tasks.find(
        (item) => item.id === suggestion.sourceId && item.status !== "done"
      );
      if (task) {
        task.plannerReason = suggestion.reason;
        task.plannerScheduledDate = suggestion.date;
        task.estimatedMinutes = suggestion.minutes;
        task.completionEvidence =
          suggestion.completionEvidence || task.completionEvidence || null;
        task.lane = suggestion.lane || task.lane || "progress";
        if (suggestion.date === localDateKey()) {
          task.status = "today";
          task.plannedDate = localDateKey();
        }
      }
    }
    if (!task) {
      const isToday = suggestion.date === localDateKey();
      task = makeTask({
        title: suggestion.taskTitle || suggestion.title,
        ownerType: suggestion.ownerType,
        ownerId: suggestion.ownerId,
        status: isToday ? "today" : "inbox",
        dueDate: suggestion.date,
        plannedDate: isToday ? localDateKey() : null,
        estimatedMinutes: suggestion.minutes,
        plannerReason: suggestion.reason,
        sourceType: suggestion.sourceType,
        sourceId: suggestion.sourceId,
        knowledgeChecklist: suggestion.children || [],
        completionEvidence: suggestion.completionEvidence || null,
        lane: suggestion.lane || "progress"
      });
      app.state.tasks.unshift(task);
    }
    suggestion.status = "accepted";
    suggestion.taskId = task.id;
    if (saveAfter) {
      saveState();
      renderPage();
      showToast("规划任务已加入待安排。");
    }
    return true;
  }

  function acceptAllPlannerSuggestions() {
    const pending = app.state.planner.suggestions.filter(
      (suggestion) => suggestion.status === "suggested"
    );
    pending.forEach((suggestion) => acceptPlannerSuggestion(suggestion.id, false));
    if (!pending.length) return;
    saveState();
    renderPage();
    showToast(`已将 ${pending.length} 项规划加入待安排。`);
  }

  function openUploadModal(ownerType, ownerId) {
    openModal({
      eyebrow: ownerTypeLabel(ownerType),
      title: `上传到「${ownerLabel(ownerType, ownerId)}」`,
      body: `
        <form data-form="upload-files">
          <input type="hidden" name="ownerType" value="${esc(ownerType)}" />
          <input type="hidden" name="ownerId" value="${esc(ownerId)}" />
          <label class="form-field">
            <span>选择文件</span>
            <input name="files" type="file" required multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.md,.txt,.jpg,.jpeg,.png" />
            <small class="field-hint">支持 PDF、Word、PowerPoint、Excel、Markdown、TXT、JPG 和 PNG。单个文件最大 50 MB。</small>
          </label>
          <div class="form-actions">
            <span class="form-note">文件保存在浏览器本地存储中，并会随“备份与恢复”导出。</span>
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("upload")} 上传</button>
          </div>
        </form>
      `
    });
  }

  function openTaskFilesModal(taskId) {
    const task = app.state.tasks.find((item) => item.id === taskId);
    if (!task) return;
    const files = fileMetadataForOwner("task", task.id);
    openModal({
      eyebrow: taskOwner(task)?.name || "任务",
      title: "任务附件",
      body: `
        <div class="completion-task">
          <span class="completion-task-mark">${icon("paperclip")}</span>
          <div>
            <strong>${esc(task.title)}</strong>
            <span>${files.length} 个附件 · ${esc(relativeDate(task.dueDate))}</span>
          </div>
        </div>
        ${renderFileList(files)}
        <form data-form="upload-files" style="margin-top:16px">
          <input type="hidden" name="ownerType" value="task" />
          <input type="hidden" name="ownerId" value="${esc(task.id)}" />
          <label class="form-field">
            <span>追加文件</span>
            <input name="files" type="file" required multiple accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.md,.txt,.jpg,.jpeg,.png" />
          </label>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">关闭</button>
            <button class="button button-primary" type="submit">${icon("upload")} 上传附件</button>
          </div>
        </form>
      `
    });
  }

  function openSettingsModal() {
    const fileCount = app.state.attachments.length;
    const fileSize = app.state.attachments.reduce((sum, file) => sum + file.size, 0);
    const installed =
      window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone;
    openModal({
      eyebrow: "Local-first",
      title: "备份与设置",
      body: `
        <div class="settings-grid">
          <section class="settings-card">
            <div class="install-card">
              <div class="install-copy">
                <strong>${installed ? "学迹已安装到当前设备" : "安装学迹"}</strong>
                <span>${
                  installed
                    ? "可以像普通应用一样从桌面或主屏幕启动。"
                    : app.installPrompt
                      ? "安装后可独立启动，并缓存页面供离线打开。"
                      : "使用浏览器菜单中的“安装应用”或“添加到主屏幕”。"
                }</span>
              </div>
              ${
                installed
                  ? `<span class="tiny-badge success">${icon("circle-check")} 已安装</span>`
                  : app.installPrompt
                    ? `<button class="button button-soft button-small" type="button" data-action="install-app">${icon("smartphone")} 安装</button>`
                    : `<span class="tiny-badge">${icon("smartphone")} PWA</span>`
              }
            </div>
          </section>
          <section class="settings-card">
            <h3>完整备份</h3>
            <p>导出任务、知识点、学习记录和附件。备份文件可能较大，请保存在安全的位置。</p>
            <div class="settings-actions">
              <button class="button button-primary button-small" type="button" data-action="export-backup">${icon("download")} 导出备份</button>
            </div>
          </section>
          <section class="settings-card">
            <h3>从备份恢复</h3>
            <p>导入会替换当前全部本地数据。导入前建议先导出一次当前备份。</p>
            <div class="settings-actions">
              <button class="button button-small" type="button" data-action="choose-import">${icon("upload")} 选择备份文件</button>
              <input id="backup-import" class="hidden" type="file" accept=".xueji-backup,.json,application/json" />
            </div>
          </section>
          <section class="settings-card">
            <h3>本地存储状态</h3>
            <p>当前有 ${fileCount} 个附件，共 ${formatBytes(fileSize)}。真实学习资料不会进入公开 GitHub。</p>
            <div class="settings-actions">
              <span class="tiny-badge success">${icon("circle-check")} 本地模式</span>
            </div>
          </section>
          <section class="settings-card">
            <h3>恢复初始课程数据</h3>
            <p>会删除当前任务、记录、附件和学习状态，并恢复本学期真实课表和课程任务库。此操作需要再次确认。</p>
            <div class="settings-actions">
              <button class="button button-danger button-small" type="button" data-action="reset-demo">${icon("rotate-ccw")} 恢复初始数据</button>
            </div>
          </section>
        </div>
      `
    });
  }

  function openXpWeightsModal() {
    openModal({
      eyebrow: "Growth model",
      title: "调整一级 XP 权重",
      body: `
        <form data-form="xp-weights">
          <p class="field-hint" style="margin:0 0 14px">一级 XP = 各二级 XP × 对应权重。权重只改变汇总结果，不修改二级积累。</p>
          <div class="form-grid">
            ${Object.entries(XP_CATEGORY_META)
              .map(
                ([category, meta]) => `
                  <label class="form-field">
                    <span>${esc(meta.label)}</span>
                    <input name="${esc(category)}" type="number" min="0" max="2" step="0.1" value="${esc(app.state.xpWeights[category] ?? 1)}" />
                  </label>
                `
              )
              .join("")}
          </div>
          <div class="form-actions">
            <button class="button" type="button" data-action="close-modal">取消</button>
            <button class="button button-primary" type="submit">${icon("save")} 保存权重</button>
          </div>
        </form>
      `
    });
  }

  async function exportBackup() {
    showToast("正在整理数据与附件，请稍候。");
    const files = [];
    for (const metadata of app.state.attachments) {
      const blob = await getFileBlob(metadata.id);
      if (!blob) continue;
      files.push({
        metadata,
        dataUrl: await blobToDataUrl(blob)
      });
    }
    const backup = {
      format: "xueji-study-trace-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      state: app.state,
      files
    };
    const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
    triggerDownload(blob, `xueji-backup-${localDateKey()}.xueji-backup`);
    showToast("备份已导出。");
  }

  async function importBackup(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const backup = JSON.parse(text);
      if (
        backup.format !== "xueji-study-trace-backup" ||
        backup.version !== 1 ||
        !backup.state?.subjects
      ) {
        throw new Error("Invalid backup format");
      }
      const confirmed = window.confirm(
        "导入备份会替换当前全部任务、记录、知识点和附件。确定继续吗？"
      );
      if (!confirmed) return;
      await clearFileStore();
      for (const item of backup.files || []) {
        if (!item.metadata?.id || !item.dataUrl) continue;
        const blob = await dataUrlToBlob(item.dataUrl);
        await putFileBlob(item.metadata.id, blob);
      }
      app.state = backup.state;
      app.state.attachments ||= [];
      app.state.reviews ||= {};
      ensurePlannerState(app.state);
      ensureDailyRoutines(app.state);
      saveState();
      closeModal();
      navigate(app.view === "subject" || app.view === "project" ? "today" : app.view, null, true);
      showToast("备份已恢复。");
    } catch (error) {
      console.error(error);
      showToast("备份文件无法读取或格式不正确。", "error");
    }
  }

  async function resetDemoData() {
    const confirmed = window.confirm(
      "这会删除当前全部任务、学习记录、学习状态和附件，并恢复本学期初始课程数据。确定继续吗？"
    );
    if (!confirmed) return;
    await clearFileStore();
    app.state = createSeedState();
    ensureDailyRoutines(app.state);
    saveState();
    closeModal();
    navigate("today", null, true);
    showToast("已恢复本学期初始课程数据。");
  }

  async function installPwa() {
    if (!app.installPrompt) {
      showToast("请使用浏览器菜单中的“安装应用”或“添加到主屏幕”。");
      return;
    }
    app.installPrompt.prompt();
    const choice = await app.installPrompt.userChoice;
    app.installPrompt = null;
    closeModal();
    showToast(choice.outcome === "accepted" ? "学迹已添加到设备。" : "已取消安装。");
  }

  async function downloadAttachment(fileId) {
    const metadata = app.state.attachments.find((file) => file.id === fileId);
    if (!metadata) return;
    const blob = await getFileBlob(fileId);
    if (!blob) {
      showToast("找不到文件内容，可能已被浏览器清理。", "error");
      return;
    }
    triggerDownload(blob, metadata.name);
  }

  async function openFilePreview(fileId) {
    const metadata = app.state.attachments.find((file) => file.id === fileId);
    if (!metadata) return;
    const blob = await getFileBlob(fileId);
    if (!blob) {
      showToast("找不到文件内容，可能已被浏览器清理。", "error");
      return;
    }

    if (app.activeFileUrl) URL.revokeObjectURL(app.activeFileUrl);
    app.activeFileUrl = URL.createObjectURL(blob);
    let preview = "";
    if (isImageFile(metadata)) {
      preview = `<div class="file-preview"><img src="${esc(app.activeFileUrl)}" alt="${esc(metadata.name)}" /></div>`;
    } else if (isPdfFile(metadata)) {
      preview = `<iframe class="file-preview-frame" src="${esc(app.activeFileUrl)}" title="${esc(metadata.name)}"></iframe>`;
    } else if (isTextFile(metadata)) {
      const text = (await blob.text()).slice(0, 120000);
      preview = `<pre class="file-preview-text">${esc(text || "文件为空。")}</pre>`;
    } else {
      preview = emptyState(
        "file-text",
        "该格式暂不支持内嵌预览",
        "可以下载后使用本机应用打开。",
        `<button class="button button-soft button-small" type="button" data-action="download-file" data-id="${esc(metadata.id)}">${icon("download")} 下载文件</button>`
      );
    }

    openModal({
      eyebrow: ownerTypeLabel(metadata.ownerType),
      title: metadata.name,
      body: `
        ${preview}
        <div class="file-preview-meta">
          <span>${esc(metadata.name.split(".").pop()?.toUpperCase() || "FILE")} · ${esc(formatBytes(metadata.size))} · ${esc(formatDate(metadata.createdAt.slice(0, 10)))}</span>
          <button class="button button-soft button-small" type="button" data-action="download-file" data-id="${esc(metadata.id)}">${icon("download")} 下载</button>
        </div>
      `
    });
  }

  async function deleteAttachment(fileId) {
    const metadata = app.state.attachments.find((file) => file.id === fileId);
    if (!metadata) return;
    const confirmed = window.confirm(`删除附件「${metadata.name}」？此操作不可撤销。`);
    if (!confirmed) return;
    app.state.attachments = app.state.attachments.filter((file) => file.id !== fileId);
    app.state.logs.forEach((log) => {
      log.fileIds = (log.fileIds || []).filter((id) => id !== fileId);
    });
    app.state.projects.forEach((project) => {
      (project.milestones || []).forEach((milestone) => {
        milestone.fileIds = (milestone.fileIds || []).filter((id) => id !== fileId);
      });
    });
    await deleteFileBlob(fileId);
    saveState();
    if (modalLayer.classList.contains("is-open")) {
      closeModal();
    }
    renderPage();
    showToast("附件已删除。");
  }

  function setTaskToday(taskId) {
    const task = app.state.tasks.find((item) => item.id === taskId);
    if (!task) return;
    task.status = "today";
    task.plannedDate = localDateKey();
    saveState();
    renderPage();
    showToast("已加入今日任务。");
  }

  function returnTaskToInbox(taskId) {
    const task = app.state.tasks.find((item) => item.id === taskId);
    if (!task) return;
    task.status = "inbox";
    task.plannedDate = null;
    saveState();
    renderPage();
    showToast("任务已移回待安排。");
  }

  function saveDailyReview() {
    const textarea = document.getElementById("review-note");
    const text = textarea?.value.trim();
    if (!text) {
      showToast("先写一句今天最值得留下的反思。", "error");
      textarea?.focus();
      return;
    }
    const today = localDateKey();
    const existing = app.state.reviews[today];
    app.state.reviews[today] = {
      text,
      savedAt: new Date().toISOString()
    };
    if (!existing) awardXp("academic", 5);
    saveState();
    renderPage();
    showToast(existing ? "今日复盘已更新。" : "今日复盘已保存，+5 XP。");
  }

  async function handleFormSubmit(event) {
    const form = event.target.closest("form[data-form]");
    if (!form) return;
    event.preventDefault();
    const kind = form.dataset.form;
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton?.setAttribute("disabled", "disabled");

    try {
      if (kind === "quick-add" || kind === "quick-add-entry") {
        const data = new FormData(form);
        const text = String(data.get("quickText") || "").trim();
        const defaultDate =
          String(data.get("defaultDate") || app.selectedCalendarDate || localDateKey());
        if (!text) throw new Error("Quick task text is empty");
        const parsed = parseQuickTask(text, defaultDate);
        openQuickAddPreview(parsed);
        return;
      }

      if (kind === "quick-task-confirm") {
        const data = new FormData(form);
        const title = String(data.get("title") || "").trim();
        const ownerValue = String(data.get("owner") || "");
        const [ownerType, ownerId] = ownerValue.split(":");
        const dateKey = String(data.get("date") || "");
        const startTime = String(data.get("startTime") || "") || null;
        const minutes = Math.max(10, Number(data.get("minutes")) || 40);
        const intent = String(data.get("intent") || "scheduled");
        const recurrenceType = String(data.get("recurrence") || "none");
        const lane = String(data.get("lane") || "progress");
        if (!title || !ownerType || !ownerId || !dateKey) {
          throw new Error("Missing quick task fields");
        }
        const recurrenceCount =
          recurrenceType === "daily" ? 14 : recurrenceType === "weekly" ? 8 : 1;
        const groupId = recurrenceType === "none" ? null : uid("recurrence");
        const baseDate = dateFromKey(dateKey);
        for (let index = 0; index < recurrenceCount; index += 1) {
          const occurrenceDate = recurrenceType === "daily"
            ? addDays(index, baseDate)
            : recurrenceType === "weekly"
              ? addDays(index * 7, baseDate)
              : baseDate;
          const occurrenceKey = localDateKey(occurrenceDate);
          const isScheduled = intent !== "deadline";
          app.state.tasks.unshift(
            makeTask({
              title,
              ownerType,
              ownerId,
              status: occurrenceKey === localDateKey() ? "today" : "inbox",
              dueDate: occurrenceKey,
              plannedDate: occurrenceKey === localDateKey() ? localDateKey() : null,
              scheduledDate: isScheduled ? occurrenceKey : null,
              startTime: isScheduled ? startTime : null,
              endTime:
                isScheduled && startTime
                  ? minutesToTime(timeToMinutes(startTime) + minutes)
                  : null,
              estimatedMinutes: minutes,
              lane,
              recurrence:
                recurrenceType === "none"
                  ? null
                  : { type: recurrenceType, weekday: weekdayNumber(baseDate) },
              recurrenceGroup: groupId
            })
          );
        }
        saveState();
        app.calendarMonth = dateKey.slice(0, 7);
        app.selectedCalendarDate = dateKey;
        closeModal();
        renderPage();
        showToast(
          recurrenceType === "none"
            ? "待办已添加。"
            : `已生成 ${recurrenceCount} 个${recurrenceType === "daily" ? "每日" : "每周"}任务。`
        );
        return;
      }

      if (kind === "knowledge-item-note") {
        const data = new FormData(form);
        const item = knowledgeItemById(String(data.get("itemId") || ""));
        if (!item) throw new Error("Knowledge item is missing");
        const incomingFiles = Array.from(data.getAll("files") || []);
        const imageFiles = incomingFiles.filter((file) =>
          ["jpg", "jpeg", "png"].includes(extensionOf(file.name))
        );
        if (imageFiles.length !== incomingFiles.length) {
          showToast("知识点学习成果仅接收 JPG、JPEG 和 PNG 图片。", "error");
        }
        const acceptedFiles = imageFiles.length
          ? await addAttachments(imageFiles, "knowledge-item", item.id)
          : [];
        const existing = knowledgeItemStateFor(item.id);
        app.state.knowledgeItemState[item.id] = {
          ...existing,
          note: String(data.get("note") || "").trim(),
          updatedAt: new Date().toISOString()
        };
        saveState();
        closeModal();
        renderPage();
        showToast(
          acceptedFiles.length
            ? `学习记录已保存，并添加 ${acceptedFiles.length} 张图片。`
            : "学习记录已保存。"
        );
        return;
      }

      if (kind === "language-vocabulary") {
        const data = new FormData(form);
        const subject = subjectById(String(data.get("subjectId") || ""));
        if (!subject || subject.category !== "language") {
          throw new Error("Missing vocabulary subject");
        }
        const entry = {
          id: uid("language-vocabulary"),
          subjectId: subject.id,
          date: String(data.get("date") || localDateKey()),
          source: String(data.get("source") || "").trim(),
          newCount: Math.max(0, Number(data.get("newCount")) || 0),
          reviewCount: Math.max(0, Number(data.get("reviewCount")) || 0),
          fuzzyCount: Math.max(0, Number(data.get("fuzzyCount")) || 0),
          minutes: Math.max(0, Number(data.get("minutes")) || 0),
          note: String(data.get("note") || "").trim(),
          createdAt: new Date().toISOString()
        };
        if (!entry.newCount && !entry.reviewCount && !entry.fuzzyCount) {
          throw new Error("Vocabulary counts are empty");
        }
        app.state.languageMetrics.vocabulary.unshift(entry);
        saveState();
        closeModal();
        renderPage();
        showToast(`${subject.name}词汇数量已记录。`);
        return;
      }

      if (kind === "language-practice") {
        const data = new FormData(form);
        const subject = subjectById(String(data.get("subjectId") || ""));
        if (!subject || subject.category !== "language") {
          throw new Error("Missing practice subject");
        }
        const questionCount = Math.max(0, Number(data.get("questionCount")) || 0);
        const rawCorrect = String(data.get("correctCount") || "").trim();
        const correctCount = rawCorrect
          ? Math.max(0, Number(rawCorrect) || 0)
          : null;
        if (!questionCount) throw new Error("Practice question count is empty");
        if (correctCount !== null && correctCount > questionCount) {
          throw new Error("Correct count exceeds question count");
        }
        app.state.languageMetrics.practice.unshift({
          id: uid("language-practice"),
          subjectId: subject.id,
          date: String(data.get("date") || localDateKey()),
          skill: String(data.get("skill") || "").trim(),
          questionCount,
          correctCount,
          minutes: Math.max(0, Number(data.get("minutes")) || 0),
          source: String(data.get("source") || "").trim(),
          note: String(data.get("note") || "").trim(),
          createdAt: new Date().toISOString()
        });
        saveState();
        closeModal();
        renderPage();
        showToast(`${subject.name}练题记录已保存。`);
        return;
      }

      if (kind === "complete-grammar-round") {
        const data = new FormData(form);
        const entry = grammarEntryById(String(data.get("entryId") || ""));
        if (!entry) throw new Error("Grammar entry is missing");
        const outcome = String(data.get("outcome") || "review");
        const existingNote = grammarNoteFor(entry.id);
        const example = String(data.get("example") || existingNote.example || "").trim();
        if (outcome === "productive" && !example) {
          throw new Error("A self-written example is required");
        }
        if (String(data.get("example") || "").trim()) {
          app.state.grammarNotes[entry.id] = {
            ...existingNote,
            example: String(data.get("example")).trim(),
            updatedAt: new Date().toISOString()
          };
        }
        const date = localDateKey();
        if (grammarCompletedOn(entry.id, date)) {
          throw new Error("Grammar already completed today");
        }
        const previousReview = grammarReviewFor(entry.id);
        const wasDueReview = grammarReviewIsDue(previousReview, date);
        const nextReview = createNextGrammarReview(
          previousReview,
          outcome,
          date,
          new Date().toISOString()
        );
        const xpAwarded = wasDueReview ? 8 : 5;
        app.state.grammarCompletions.unshift({
          id: uid("grammar-completion"),
          grammarId: entry.id,
          date,
          outcome,
          note: String(data.get("note") || "").trim(),
          wasDueReview,
          xpAwarded,
          createdAt: new Date().toISOString()
        });
        app.state.grammarReviews[entry.id] = {
          grammarId: entry.id,
          ...nextReview
        };
        awardXp("academic", xpAwarded);
        if (outcome === "productive") {
          app.state.grammarProgress[entry.id] = {
            status: "productive",
            updatedAt: new Date().toISOString()
          };
        }
        if (app.state.languageFocus?.japanese?.entryId === entry.id) {
          app.state.languageFocus.japanese = {
            entryId: entry.id,
            date
          };
        }
        saveState();
        closeModal();
        renderPage();
        showToast(
          outcome === "productive"
            ? `已记录能产出，+${xpAwarded} XP；下次复习 ${formatShortDate(nextReview.dueDate)}。`
            : `已记录本轮，+${xpAwarded} XP；明天继续复习。`
        );
        return;
      }

      if (kind === "grammar-note-save") {
        const data = new FormData(form);
        const entry = grammarEntryById(String(data.get("entryId") || ""));
        if (!entry) throw new Error("Grammar entry is missing");
        const note = {
          meaning: String(data.get("meaning") || "").trim(),
          connection: String(data.get("connection") || "").trim(),
          example: String(data.get("example") || "").trim(),
          mistakes: String(data.get("mistakes") || "").trim(),
          updatedAt: new Date().toISOString()
        };
        if (!grammarNoteHasContent(note)) {
          throw new Error("Grammar note is empty");
        }
        app.state.grammarNotes[entry.id] = note;
        saveState();
        closeModal();
        renderPage();
        showToast("语法笔记已保存。");
        return;
      }

      if (kind === "language-reward") {
        const data = new FormData(form);
        app.state.languageRewards.japanese = {
          targetName: String(data.get("targetName") || "JLPT 一年真题会员"),
          targetPoints: Math.max(1, Number(data.get("targetPoints")) || 1000),
          availablePoints: Math.max(0, Number(data.get("availablePoints")) || 0),
          lockedPoints: Math.max(0, Number(data.get("lockedPoints")) || 0),
          unlockDate: String(data.get("unlockDate") || ""),
          conditionalBonus: Math.max(
            0,
            Number(data.get("conditionalBonus")) || 0
          ),
          updatedAt: new Date().toISOString()
        };
        saveState();
        closeModal();
        renderPage();
        showToast("识日积分快照已更新。");
        return;
      }

      if (kind === "journal-entry-save") {
        const data = new FormData(form);
        const rawBody = String(data.get("body") || "").trim();
        if (!rawBody) throw new Error("Journal body is empty");
        const defaultDate =
          String(data.get("defaultDate") || app.selectedCalendarDate || localDateKey());
        const forcedType = String(data.get("forcedType") || "auto");
        const customTags = String(data.get("customTags") || "")
          .split(/[\s,，#]+/)
          .map((tag) => tag.trim())
          .filter(Boolean);
        const selectedTags = data.getAll("tags").map(String);
        const bodyTags = extractJournalTags(rawBody);
        const tags = [...new Set([...selectedTags, ...customTags, ...bodyTags])].slice(0, 20);
        const cleanBody = rawBody
          .replace(/#[^\s#，,。！!？?]+/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const parsed = parseJournalText(cleanBody, defaultDate, forcedType);
        const forcedDate = String(data.get("eventDate") || "");
        const forcedTime = String(data.get("eventTime") || "");
        const entryId = uid("journal");
        const acceptedFiles = await addAttachments(
          data.getAll("files"),
          "journal",
          entryId
        );
        const eventDate = forcedDate || parsed.eventDate;
        const kindValue =
          forcedType === "activity" ||
          forcedDate ||
          (forcedType === "auto" && parsed.kind === "activity")
            ? "activity"
            : "diary";
        const status =
          kindValue === "activity" && eventDate && eventDate > localDateKey()
            ? "planned"
            : "completed";
        const xpCategory = xpCategoryFromTags(tags);
        app.state.journalEntries.unshift({
          id: entryId,
          kind: kindValue,
          title: journalTitleFromBody(cleanBody),
          body: cleanBody,
          tags,
          eventDate: kindValue === "activity" ? eventDate : null,
          startTime: kindValue === "activity" ? forcedTime || parsed.startTime : null,
          endTime: null,
          status,
          createdAt: new Date().toISOString(),
          updates: [],
          fileIds: acceptedFiles.map((file) => file.id),
          xpCategory,
          xpAwarded: xpCategory ? 5 : 0
        });
        if (xpCategory) awardXp(xpCategory, 5);
        saveState();
        closeModal();
        app.recordTab = "journal";
        renderPage();
        showToast(xpCategory ? "快记已保存，并记录少量成长。" : "快记已保存。");
        return;
      }

      if (kind === "journal-update-save") {
        const data = new FormData(form);
        const entry = app.state.journalEntries.find(
          (item) => item.id === String(data.get("entryId") || "")
        );
        const body = String(data.get("updateBody") || "").trim();
        if (!entry || !body) throw new Error("Missing journal update");
        const updateId = uid("journal-update");
        const acceptedFiles = await addAttachments(
          data.getAll("files"),
          "journal",
          entry.id
        );
        entry.updates ||= [];
        entry.updates.push({
          id: updateId,
          body,
          createdAt: new Date().toISOString(),
          fileIds: acceptedFiles.map((file) => file.id),
          xpAwarded: entry.xpCategory ? 2 : 0
        });
        if (entry.xpCategory) awardXp(entry.xpCategory, 2);
        saveState();
        closeModal();
        app.recordTab = "journal";
        renderPage();
        showToast(entry.xpCategory ? "补记已保存，+2 对应维度 XP。" : "补记已保存。");
        return;
      }

      if (kind === "xp-weights") {
        const data = new FormData(form);
        Object.keys(XP_CATEGORY_META).forEach((category) => {
          app.state.xpWeights[category] = Math.max(
            0,
            Math.min(2, Number(data.get(category)) || 0)
          );
        });
        app.state.xp = calculateOverallXp();
        saveState();
        closeModal();
        renderPage();
        showToast("成长权重已更新。");
        return;
      }

      if (kind === "new-task") {
        const data = new FormData(form);
        const title = String(data.get("title") || "").trim();
        const ownerValue = String(data.get("owner") || "");
        const [ownerType, ownerId] = ownerValue.split(":");
        const dueDate = String(data.get("dueDate") || "");
        const estimatedMinutes = Math.max(
          15,
          Math.min(240, Number(data.get("estimatedMinutes")) || 45)
        );
        if (!title || !ownerId || !dueDate) throw new Error("Missing task fields");
        app.state.tasks.unshift(
          makeTask({
            title,
            ownerType,
            ownerId,
            dueDate,
            status: "inbox",
            estimatedMinutes
          })
        );
        saveState();
        closeModal();
        app.taskTab = "inbox";
        renderPage();
        showToast("新任务已加入待安排。");
        return;
      }

      if (kind === "complete-task") {
        const data = new FormData(form);
        const taskId = String(data.get("taskId") || "");
        const task = app.state.tasks.find((item) => item.id === taskId);
        if (!task) throw new Error("Task not found");
        const summary = String(data.get("summary") || "").trim() || `完成了「${task.title}」。`;
        const kpId = String(data.get("kpId") || "");
        const kpStatus = String(data.get("kpStatus") || "learning");
        const logId = uid("log");
        const acceptedFiles = await addAttachments(data.getAll("files"), "record", logId);

        task.status = "done";
        task.completedAt = new Date().toISOString();
        task.plannedDate = task.plannedDate || localDateKey();

        let xp = 20;
        if (kpId && task.ownerType === "subject") {
          const subject = subjectById(task.ownerId);
          const point = subject?.knowledgePoints.find((item) => item.id === kpId);
          if (point) {
            point.status = kpStatus;
            point.updatedAt = new Date().toISOString();
            if (kpStatus === "mastered") xp += 10;
          }
        }

        const nextTitle = String(data.get("nextTitle") || "").trim();
        const nextDue = String(data.get("nextDue") || dateWithOffset(2));
        if (nextTitle) {
          app.state.tasks.unshift(
            makeTask({
              title: nextTitle,
              ownerType: task.ownerType,
              ownerId: task.ownerId,
              dueDate: nextDue,
              status: "inbox"
            })
          );
        }

        app.state.logs.unshift({
          id: logId,
          taskId: task.id,
          title: task.title,
          ownerType: task.ownerType,
          ownerId: task.ownerId,
          summary,
          createdAt: new Date().toISOString(),
          fileIds: acceptedFiles.map((file) => file.id),
          xp
        });
        awardXp("academic", xp);
        saveState();
        closeModal();
        renderPage();
        showToast(`任务已完成，留下一条学习记录，+${xp} XP。`);
        return;
      }

      if (kind === "add-kp") {
        const data = new FormData(form);
        const subject = subjectById(String(data.get("subjectId") || ""));
        const title = String(data.get("title") || "").trim();
        const chapter = String(data.get("chapter") || "").trim();
        const status = String(data.get("status") || "learning");
        if (!subject || !title || !chapter) throw new Error("Missing knowledge fields");
        subject.knowledgePoints.push(makeKp(chapter, title, status));
        saveState();
        closeModal();
        renderPage();
        showToast("知识点已添加。");
        return;
      }

      if (kind === "add-milestone") {
        const data = new FormData(form);
        const project = projectById(String(data.get("projectId") || ""));
        const title = String(data.get("title") || "").trim();
        const deliverable = String(data.get("deliverable") || "").trim();
        const dueDate = String(data.get("dueDate") || "");
        if (!project || !title || !dueDate) throw new Error("Missing milestone fields");
        project.milestones ||= [];
        project.milestones.push(
          makeMilestone({
            title,
            deliverable,
            dueDate,
            status: "todo"
          })
        );
        saveState();
        closeModal();
        renderPage();
        showToast("项目里程碑已添加。");
        return;
      }

      if (kind === "link-milestone-files") {
        const data = new FormData(form);
        const project = projectById(String(data.get("projectId") || ""));
        const milestone = project?.milestones?.find(
          (item) => item.id === String(data.get("milestoneId") || "")
        );
        if (!project || !milestone) throw new Error("Milestone not found");
        milestone.fileIds = data.getAll("fileIds").map(String);
        saveState();
        closeModal();
        renderPage();
        showToast("里程碑关联文件已更新。");
        return;
      }

      if (kind === "planner-settings") {
        const data = new FormData(form);
        const semesterStartDate = String(data.get("semesterStartDate") || "");
        const planningStartDate = String(data.get("planningStartDate") || "");
        const examWindowStart = String(data.get("examWindowStart") || "");
        const examWindowEnd = String(data.get("examWindowEnd") || "");
        const scheduleText = String(data.get("scheduleText") || "");
        const totalWeeks = Number(data.get("totalWeeks") || 18);
        if (!semesterStartDate || !planningStartDate || !examWindowStart || !examWindowEnd) {
          throw new Error("Missing planner dates");
        }
        if (examWindowEnd < examWindowStart) {
          throw new Error("Exam window order invalid");
        }
        const parsed = scheduleText.trim()
          ? parseScheduleText(scheduleText)
          : { rules: [], errors: [] };
        if (scheduleText.trim() && !parsed.rules.length) {
          throw new Error("Schedule parsing failed");
        }
        app.state.planner.semesterName =
          String(data.get("semesterName") || "").trim() || "当前学期";
        app.state.planner.semesterStartDate = semesterStartDate;
        app.state.planner.totalWeeks = Math.max(1, Math.min(30, totalWeeks));
        app.state.planner.planningStartDate = planningStartDate;
        app.state.planner.examWindowStart = examWindowStart;
        app.state.planner.examWindowEnd = examWindowEnd;
        app.state.planner.suggestions = [];
        app.state.planner.generatedAt = null;
        app.state.scheduleRules = parsed.rules.sort(
          (a, b) =>
            a.weekday - b.weekday ||
            a.start.localeCompare(b.start) ||
            a.title.localeCompare(b.title, "zh-CN")
        );
        app.state.subjects.forEach((subject) => {
          if (subject.examWeight) {
            subject.examWindowStart = examWindowStart;
            subject.examWindowEnd = examWindowEnd;
            const weight = String(data.get(`weight_${subject.id}`) || subject.examWeight);
            if (EXAM_WEIGHTS[weight]) subject.examWeight = weight;
          }
        });
        saveState();
        closeModal();
        renderPage();
        showToast(
          parsed.errors.length
            ? `已保存 ${parsed.rules.length} 个课程时段，跳过 ${parsed.errors.length} 行。`
            : `已保存 ${parsed.rules.length} 个课程时段。`
        );
        return;
      }

      if (kind === "project-log") {
        const data = new FormData(form);
        const projectId = String(data.get("projectId") || "");
        const project = projectById(projectId);
        const summary = String(data.get("summary") || "").trim();
        if (!project || !summary) throw new Error("Missing project log fields");
        const logId = uid("log");
        const acceptedFiles = await addAttachments(data.getAll("files"), "project", project.id);
        const inferredTitle =
          summary.split(/[。！？\n]/)[0].slice(0, 34).trim() || "项目工作记录";
        app.state.logs.unshift({
          id: logId,
          taskId: null,
          title: inferredTitle,
          ownerType: "project",
          ownerId: project.id,
          summary,
          createdAt: new Date().toISOString(),
          fileIds: acceptedFiles.map((file) => file.id),
          xp: 15
        });
        const nextTitle = String(data.get("nextTitle") || "").trim();
        const nextDue = String(data.get("nextDue") || dateWithOffset(2));
        if (nextTitle) {
          app.state.tasks.unshift(
            makeTask({
              title: nextTitle,
              ownerType: "project",
              ownerId: project.id,
              dueDate: nextDue,
              status: "inbox"
            })
          );
        }
        awardXp(projectXpCategory(project.id), 15);
        saveState();
        closeModal();
        renderPage();
        showToast("项目记录已保存，+15 XP。");
        return;
      }

      if (kind === "upload-files") {
        const data = new FormData(form);
        const ownerType = String(data.get("ownerType") || "");
        const ownerId = String(data.get("ownerId") || "");
        const acceptedFiles = await addAttachments(data.getAll("files"), ownerType, ownerId);
        if (!acceptedFiles.length) throw new Error("No accepted files");
        saveState();
        closeModal();
        renderPage();
        showToast(`已保存 ${acceptedFiles.length} 个附件。`);
      }
    } catch (error) {
      console.error(error);
      showToast("操作没有完成，请检查填写内容和文件格式。", "error");
    } finally {
      submitButton?.removeAttribute("disabled");
    }
  }

  function updateKnowledgeStatus(select) {
    const subject = subjectById(select.dataset.subject);
    const point = subject?.knowledgePoints.find((item) => item.id === select.dataset.id);
    if (!point) return;
    point.status = select.value;
    point.updatedAt = new Date().toISOString();
    const scrollY = window.scrollY;
    saveState();
    renderPage();
    window.scrollTo(0, scrollY);
    showToast("知识点状态已更新。");
  }

  function updateGrammarStatus(select) {
    const entry = grammarEntryById(select.dataset.id);
    const level = japaneseGrammarCatalog()?.levels.find(
      (item) => item.id === entry?.level
    );
    if (
      !entry ||
      entry.needsReview ||
      level?.scope === "locked" ||
      !Object.hasOwn(GRAMMAR_STATUS_META, select.value)
    ) {
      return;
    }
    if (select.value === "productive" && !grammarNoteFor(entry.id).example.trim()) {
      select.value = grammarProgressFor(entry.id).status;
      showToast("标记能产出前，请先写一条自己的例句。", "error");
      openGrammarNoteModal(entry.id, true);
      return;
    }
    app.state.grammarProgress ||= {};
    app.state.grammarProgress[entry.id] = {
      status: select.value,
      updatedAt: new Date().toISOString()
    };
    if (select.value === "productive" && !grammarReviewFor(entry.id)) {
      app.state.grammarReviews[entry.id] = {
        grammarId: entry.id,
        ...createNextGrammarReview(
          null,
          "productive",
          localDateKey(),
          new Date().toISOString()
        )
      };
    }
    const scrollY = window.scrollY;
    saveState();
    renderPage();
    window.scrollTo(0, scrollY);
    showToast(`语法状态已更新为“${GRAMMAR_STATUS_META[select.value].label}”。`);
  }

  function parseHash() {
    const raw = window.location.hash.replace(/^#/, "");
    if (!raw) return { view: "today", id: null };
    const [view, id] = raw.split("/");
    if (view === "subject") return { view: "subject", id };
    if (view === "project") return { view: "project", id };
    const views = new Set([
      "today",
      "planner",
      "subjects",
      "projects",
      "records",
      "growth"
    ]);
    return { view: views.has(view) ? view : "today", id: null };
  }

  function navigate(view, id = null, pushHash = true) {
    if (view === "subject" && !subjectById(id)) {
      view = "subjects";
      id = null;
    }
    if (view === "project" && !projectById(id)) {
      view = "projects";
      id = null;
    }
    app.view = view;
    app.focusId = id;
    if (pushHash) {
      const hash = `#${view}${id ? `/${id}` : ""}`;
      if (window.location.hash !== hash) {
        history.pushState(null, "", hash);
      }
    }
    renderPage();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function updateChrome() {
    const titles = {
      today: "今日",
      planner: "规划",
      subjects: "学科",
      subject: "学科",
      projects: "项目",
      project: "项目",
      records: "学习记录",
      growth: "成长"
    };
    pageTitle.textContent = titles[app.view] || "学迹";
    topDate.textContent = displayToday();
    const activeView =
      app.view === "subject" ? "subjects" : app.view === "project" ? "projects" : app.view;
    document
      .querySelectorAll(".nav-item[data-nav], .mobile-nav-item[data-nav]")
      .forEach((button) => {
        const active = button.dataset.nav === activeView;
        button.classList.toggle("is-active", active);
        if (active) {
          button.setAttribute("aria-current", "page");
        } else {
          button.removeAttribute("aria-current");
        }
      });
    const level = levelInfo();
    sidebarLevel.textContent = `Lv. ${level.level} · ${level.name}`;
  }

  function renderPage() {
    updateChrome();
    if (app.view === "today") renderToday();
    else if (app.view === "planner") renderPlanner();
    else if (app.view === "subjects") renderSubjects();
    else if (app.view === "subject") renderSubjectDetail(subjectById(app.focusId));
    else if (app.view === "projects") renderProjects();
    else if (app.view === "project") renderProjectDetail(projectById(app.focusId));
    else if (app.view === "records") renderRecords();
    else if (app.view === "growth") renderGrowth();
    else renderToday();

    hydrateStaticIcons();
    viewRoot.classList.remove("page-enter");
    void viewRoot.offsetWidth;
    viewRoot.classList.add("page-enter");
  }

  async function handleClick(event) {
    const navTarget = event.target.closest("[data-nav]");
    if (navTarget) {
      event.preventDefault();
      navigate(navTarget.dataset.nav);
      return;
    }

    const actionTarget = event.target.closest("[data-action]");
    if (actionTarget) {
      const action = actionTarget.dataset.action;
      const id = actionTarget.dataset.id;

      if (action === "close-modal") {
        closeModal();
        return;
      }
      if (action === "calendar-month") {
        shiftCalendarMonth(Number(actionTarget.dataset.delta) || 0);
        renderPage();
        return;
      }
      if (action === "calendar-today") {
        app.calendarMonth = localDateKey().slice(0, 7);
        app.selectedCalendarDate = localDateKey();
        renderPage();
        return;
      }
      if (action === "calendar-select-date") {
        const dateKey = actionTarget.dataset.date;
        if (!dateKey) return;
        app.selectedCalendarDate = dateKey;
        app.calendarMonth = dateKey.slice(0, 7);
        renderPage();
        return;
      }
      if (action === "calendar-quick-add") {
        openQuickAddEntry(actionTarget.dataset.date || app.selectedCalendarDate);
        return;
      }
      if (action === "calendar-journal-add") {
        openJournalEntryModal(
          actionTarget.dataset.date || app.selectedCalendarDate,
          "activity"
        );
        return;
      }
      if (action === "open-journal-entry") {
        openJournalEntryModal(app.selectedCalendarDate, "auto");
        return;
      }
      if (action === "record-tab") {
        app.recordTab = actionTarget.dataset.tab || "learning";
        renderPage();
        return;
      }
      if (action === "journal-tag-filter") {
        app.journalTag = actionTarget.dataset.tag || "all";
        renderPage();
        return;
      }
      if (action === "journal-update") {
        openJournalUpdateModal(id);
        return;
      }
      if (action === "export-journal") {
        exportJournalMarkdown();
        return;
      }
      if (action === "export-journal-json") {
        exportJournalJson();
        return;
      }
      if (action === "delete-journal") {
        const entry = app.state.journalEntries.find((item) => item.id === id);
        if (!entry) return;
        if (!window.confirm(`删除快记「${entry.title}」？`)) return;
        if (entry.xpCategory) {
          const totalAwarded =
            Number(entry.xpAwarded || 0) +
            (entry.updates || []).reduce(
              (sum, update) => sum + Number(update.xpAwarded || 0),
              0
            );
          app.state.xpCategories[entry.xpCategory] = Math.max(
            0,
            Number(app.state.xpCategories[entry.xpCategory] || 0) - totalAwarded
          );
          app.state.xp = calculateOverallXp();
        }
        const fileIds = [
          ...(entry.fileIds || []),
          ...(entry.updates || []).flatMap((update) => update.fileIds || [])
        ];
        for (const fileId of fileIds) {
          await deleteFileBlob(fileId);
        }
        const fileIdSet = new Set(fileIds);
        app.state.attachments = app.state.attachments.filter(
          (file) => !fileIdSet.has(file.id)
        );
        app.state.journalEntries = app.state.journalEntries.filter(
          (item) => item.id !== entry.id
        );
        saveState();
        renderPage();
        showToast("快记已删除。");
        return;
      }
      if (action === "new-task") {
        openNewTaskModal(actionTarget.dataset.owner || "subject:organic");
        return;
      }
      if (action === "planner-settings") {
        openPlannerSettingsModal();
        return;
      }
      if (action === "generate-plan") {
        generatePlannerSuggestions("week");
        return;
      }
      if (action === "generate-exam-plan") {
        generatePlannerSuggestions("exam");
        return;
      }
      if (action === "accept-plan-suggestion") {
        acceptPlannerSuggestion(id);
        return;
      }
      if (action === "view-suggestion") {
        openSuggestionDetails(id);
        return;
      }
      if (action === "accept-all-plan") {
        acceptAllPlannerSuggestions();
        return;
      }
      if (action === "task-tab") {
        app.taskTab = actionTarget.dataset.tab;
        renderPage();
        return;
      }
      if (action === "task-complete") {
        openCompletionModal(id);
        return;
      }
      if (action === "task-details") {
        openTaskDetails(id);
        return;
      }
      if (action === "task-move-today") {
        setTaskToday(id);
        return;
      }
      if (action === "task-return-inbox") {
        returnTaskToInbox(id);
        return;
      }
      if (action === "task-files") {
        openTaskFilesModal(id);
        return;
      }
      if (action === "save-review") {
        saveDailyReview();
        return;
      }
      if (action === "add-kp") {
        openAddKpModal(id);
        return;
      }
      if (action === "knowledge-item-note") {
        openKnowledgeItemNoteModal(id);
        return;
      }
      if (action === "delete-kp") {
        const subject = subjectById(actionTarget.dataset.subject);
        const point = subject?.knowledgePoints.find((item) => item.id === id);
        if (!subject || !point) return;
        if (!window.confirm(`删除知识点「${point.title}」？`)) return;
        const itemIds = new Set((point.children || []).map((child) => child.id));
        const ownedFiles = app.state.attachments.filter(
          (file) =>
            file.ownerType === "knowledge-item" && itemIds.has(file.ownerId)
        );
        for (const file of ownedFiles) {
          await deleteFileBlob(file.id);
          delete app.state.knowledgeItemState[file.ownerId];
        }
        const ownedFileIds = new Set(ownedFiles.map((file) => file.id));
        app.state.attachments = app.state.attachments.filter(
          (file) => !ownedFileIds.has(file.id)
        );
        itemIds.forEach((itemId) => delete app.state.knowledgeItemState[itemId]);
        subject.knowledgePoints = subject.knowledgePoints.filter((item) => item.id !== id);
        saveState();
        renderPage();
        showToast("知识点已删除。");
        return;
      }
      if (action === "record-language-vocabulary") {
        openLanguageVocabularyModal(id);
        return;
      }
      if (action === "record-language-practice") {
        openLanguagePracticeModal(id);
        return;
      }
      if (action === "complete-grammar-round") {
        openGrammarCompletionModal(id);
        return;
      }
      if (action === "update-language-reward") {
        openLanguageRewardModal();
        return;
      }
      if (action === "choose-grammar-focus") {
        navigate("subject", "japanese");
        return;
      }
      if (action === "open-grammar-note") {
        openGrammarNoteModal(id);
        return;
      }
      if (action === "skip-grammar-review") {
        const entry = grammarEntryById(id);
        const review = grammarReviewFor(id);
        if (!entry || !review) return;
        app.state.grammarReviews[id] = {
          grammarId: id,
          ...skipGrammarReview(review, localDateKey())
        };
        if (app.state.languageFocus?.japanese?.entryId === id) {
          delete app.state.languageFocus.japanese;
        }
        saveState();
        renderPage();
        showToast("复习已顺延到明天，不会改变掌握状态。");
        return;
      }
      if (action === "quick-skip-grammar") {
        const entry = grammarEntryById(id);
        const level = japaneseGrammarCatalog()?.levels.find(
          (item) => item.id === entry?.level
        );
        if (!entry || entry.needsReview || level?.scope === "locked") return;
        app.state.grammarQuickSkips[entry.id] = {
          updatedAt: new Date().toISOString()
        };
        app.state.grammarReviews[entry.id] = {
          grammarId: entry.id,
          ...(grammarReviewFor(entry.id) || {}),
          dueDate: dateWithOffset(14),
          intervalDays: 14,
          lastOutcome: "quick-skip",
          skippedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        if (app.state.languageFocus?.japanese?.entryId === entry.id) {
          delete app.state.languageFocus.japanese;
        }
        saveState();
        closeModal();
        renderPage();
        showToast(`已快速跳过「${entry.pattern}」，不会标记为已掌握。`);
        return;
      }
      if (action === "set-grammar-focus") {
        const entry = grammarEntryById(id);
        const level = japaneseGrammarCatalog()?.levels.find(
          (item) => item.id === entry?.level
        );
        if (!entry || entry.needsReview || level?.scope === "locked") return;
        app.state.languageFocus.japanese = {
          entryId: entry.id,
          date: localDateKey()
        };
        const scrollY = window.scrollY;
        saveState();
        renderPage();
        window.scrollTo(0, scrollY);
        showToast(`已将「${entry.pattern}」设为今日语法重点。`);
        return;
      }
      if (action === "grammar-level") {
        const level = String(actionTarget.dataset.level || "");
        if (!japaneseGrammarCatalog()?.levels.some((item) => item.id === level)) {
          return;
        }
        app.grammarLevel = level;
        app.grammarStatus = "all";
        app.grammarLimit = 80;
        renderPage();
        return;
      }
      if (action === "grammar-status") {
        const status = String(actionTarget.dataset.status || "all");
        const allowed = ["all", "pending", ...Object.keys(GRAMMAR_STATUS_META)];
        if (!allowed.includes(status)) return;
        app.grammarStatus = status;
        app.grammarLimit = 80;
        renderPage();
        return;
      }
      if (action === "grammar-show-more") {
        app.grammarLimit += 80;
        renderPage();
        return;
      }
      if (action === "subject-filter") {
        app.subjectFilter = actionTarget.dataset.filter;
        renderPage();
        return;
      }
      if (action === "record-filter") {
        app.recordFilter = actionTarget.dataset.filter;
        renderPage();
        return;
      }
      if (action === "add-project-log") {
        openProjectLogModal(id);
        return;
      }
      if (action === "add-milestone") {
        openMilestoneModal(id);
        return;
      }
      if (action === "toggle-milestone") {
        const project = projectById(actionTarget.dataset.project);
        const milestone = project?.milestones?.find((item) => item.id === id);
        if (!project || !milestone) return;
        const wasDone = milestone.status === "done";
        milestone.status = wasDone ? "todo" : "done";
        milestone.completedAt = wasDone ? null : new Date().toISOString();
        if (!wasDone) awardXp(projectXpCategory(project.id), 30);
        saveState();
        renderPage();
        showToast(wasDone ? "里程碑已恢复为待推进。" : "里程碑已完成，+30 XP。");
        return;
      }
      if (action === "delete-milestone") {
        const project = projectById(actionTarget.dataset.project);
        const milestone = project?.milestones?.find((item) => item.id === id);
        if (!project || !milestone) return;
        if (!window.confirm(`删除里程碑「${milestone.title}」？`)) return;
        project.milestones = project.milestones.filter((item) => item.id !== id);
        saveState();
        renderPage();
        showToast("里程碑已删除。");
        return;
      }
      if (action === "link-milestone-files") {
        openMilestoneFilesModal(actionTarget.dataset.project, id);
        return;
      }
      if (action === "upload-project-file") {
        openUploadModal("project", id);
        return;
      }
      if (action === "download-file") {
        await downloadAttachment(id);
        return;
      }
      if (action === "preview-file") {
        await openFilePreview(id);
        return;
      }
      if (action === "delete-file") {
        await deleteAttachment(id);
        return;
      }
      if (action === "open-settings") {
        openSettingsModal();
        return;
      }
      if (action === "xp-weights") {
        openXpWeightsModal();
        return;
      }
      if (action === "choose-import") {
        document.getElementById("backup-import")?.click();
        return;
      }
      if (action === "export-backup") {
        await exportBackup();
        return;
      }
      if (action === "reset-demo") {
        await resetDemoData();
        return;
      }
      if (action === "install-app") {
        await installPwa();
        return;
      }
    }

    const routeTarget = event.target.closest("[data-route]");
    if (routeTarget) {
      navigate(routeTarget.dataset.route, routeTarget.dataset.id);
    }
  }

  function handleKeydown(event) {
    if (event.key === "Escape" && modalLayer.classList.contains("is-open")) {
      closeModal();
      return;
    }
    if (
      (event.key === "Enter" || event.key === " ") &&
      event.target.matches("[data-route]")
    ) {
      event.preventDefault();
      navigate(event.target.dataset.route, event.target.dataset.id);
    }
  }

  function handleChange(event) {
    const target = event.target;
    if (target.matches('input[data-action="toggle-knowledge-item"]')) {
      updateKnowledgeItemChecked(target);
      return;
    }
    if (target.matches('select[data-action="update-kp"]')) {
      updateKnowledgeStatus(target);
      return;
    }
    if (target.matches('select[data-action="update-grammar"]')) {
      updateGrammarStatus(target);
      return;
    }
    if (target.id === "backup-import") {
      importBackup(target.files?.[0]).finally(() => {
        target.value = "";
      });
    }
  }

  function handleInput(event) {
    if (event.target.id === "grammar-search") {
      app.grammarQuery = event.target.value;
      app.grammarLimit = 80;
      const cursor = event.target.selectionStart;
      renderPage();
      const input = document.getElementById("grammar-search");
      if (input) {
        input.focus();
        input.setSelectionRange(cursor, cursor);
      }
    }
    if (event.target.id === "record-search") {
      app.recordQuery = event.target.value;
      const cursor = event.target.selectionStart;
      renderPage();
      const input = document.getElementById("record-search");
      if (input) {
        input.focus();
        input.setSelectionRange(cursor, cursor);
      }
    }
    if (event.target.id === "journal-search") {
      app.journalQuery = event.target.value;
      const cursor = event.target.selectionStart;
      renderPage();
      const input = document.getElementById("journal-search");
      if (input) {
        input.focus();
        input.setSelectionRange(cursor, cursor);
      }
    }
  }

  function initialize() {
    loadState();
    hydrateStaticIcons();
    const route = parseHash();
    app.view = route.view;
    app.focusId = route.id;
    renderPage();

    document.addEventListener("click", (event) => {
      handleClick(event).catch((error) => {
        console.error(error);
        showToast("操作没有完成，请稍后重试。", "error");
      });
    });
    document.addEventListener("submit", handleFormSubmit);
    document.addEventListener("change", handleChange);
    document.addEventListener("input", handleInput);
    document.addEventListener("keydown", handleKeydown);
    window.addEventListener("popstate", () => {
      const next = parseHash();
      app.view = next.view;
      app.focusId = next.id;
      updateChrome();
      renderPage();
    });
    window.addEventListener("hashchange", () => {
      const next = parseHash();
      if (next.view !== app.view || next.id !== app.focusId) {
        app.view = next.view;
        app.focusId = next.id;
        renderPage();
      }
    });
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      app.installPrompt = event;
    });
    window.addEventListener("appinstalled", () => {
      app.installPrompt = null;
      showToast("学迹已安装到当前设备。");
    });
    window.addEventListener("offline", () => {
      showToast("当前处于离线状态，已缓存的页面仍可继续使用。");
    });
    window.addEventListener("online", () => {
      showToast("网络已恢复。");
    });
    if ("serviceWorker" in navigator && ["http:", "https:"].includes(location.protocol)) {
      navigator.serviceWorker.register("./sw.js").catch((error) => {
        console.warn("Service worker registration failed", error);
      });
    }
  }

  initialize();
})();
