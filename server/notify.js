import { dayKey, log } from './util.js';

// {n} = current streak. Keep each text short: Pi shows it inside the Notification Center.
const TEXT = {
  en: ['Today’s puzzles are live', 'Solve them to keep your {n}-day streak.', 'New puzzles are waiting for you.'],
  fa: ['معماهای امروز آماده‌اند', 'برای حفظ رشتهٔ {n} روزه‌ات حلشان کن.', 'معماهای جدید منتظرت هستند.'],
  ar: ['ألغاز اليوم جاهزة', 'احلّها لتحافظ على سلسلة {n} يوم.', 'ألغاز جديدة بانتظارك.'],
  es: ['Los puzzles de hoy ya están listos', 'Resÿlvelos para mantener tu racha de {n} días.', 'Hay puzzles nuevos esperándote.'],
  id: ['Teka-teki hari ini sudah siap', 'Selesaikan untuk menjaga rangkaian {n} harimu.', 'Teka-teki baru menunggumu.'],
  tr: ['Bugünün bulmacaları hazır', '{n} günlük serini korumak için çöz.', 'Yeni bulmacalar seni bekliyor.'],
  vi: ['Ô số hôm nay đã sẵn sàng', 'Giải để giữ chuỗi {n} ngày của bạn.', 'Ô số mới đang chờ bạn.'],
};

export function reminderText(lang, streak) {
  const t = TEXT[lang] || TEXT.en;
  return streak > 0 ? [t[0], t[1].replace('{n}', String(streak))] : [t[0], t[2]];
}

/**
 * Daily reminder through the Pi Notification Center. Only players who switched the reminder on get it,
 * at most one per day, and only when they have not solved a puzzle yet.
 */
export function createNotifier({ db, pi, config, now }) {
  const st = {
    getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    audience: db.prepare(`SELECT uid, lang, streak, last_play_day FROM users
      WHERE notify_optin = 1
        AND uid NOT IN (SELECT uid FROM plays WHERE day = ? AND status = 'solved')`),
  };

  async function dailyReminder() {
    if (!config.enableNotifications) return { skipped: 'disabled' };
    const t = now();
    const day = dayKey(t);
    if (new Date(t).getUTCHours() < config.notifyHourUtc) return { skipped: 'too_early' };
    if (st.getMeta.get('notified_day')?.value === day) return { skipped: 'already_sent' };
    st.setMeta.run('notified_day', day); // at-most-once per day, even if the process restarts mid-send

    const yesterday = dayKey(t - 86_400_000);
    const items = st.audience.all(day).map((u) => {
      const alive = u.last_play_day === yesterday || u.last_play_day === day;
      const [title, body] = reminderText(u.lang, alive ? u.streak : 0);
      return { user_uid: u.uid, title, body, subroute: '/daily' };
    });
    let sent = 0;
    for (let i = 0; i < items.length; i += 256) {
      const chunk = items.slice(i, i + 256);
      try {
        await pi.notify(chunk);
        sent += chunk.length;
      } catch (err) {
        log('warn', 'notify chunk failed', { status: err.status, size: chunk.length });
      }
    }
    log('info', 'daily reminder', { day, audience: items.length, sent });
    return { sent, audience: items.length };
  }

  return { dailyReminder };
}
