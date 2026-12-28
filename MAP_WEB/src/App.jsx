import { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { auth, googleProvider, db } from './firebase';
import { signInWithPopup, signOut, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, setDoc, collection, getDocs, onSnapshot, query, where, limit, addDoc, Timestamp, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { X, Download, LogOut, Settings, Shield, Bell, FileText, CheckCircle2, MessageSquare, Send, Pencil, Trash2, Check, CheckSquare, Square, Plus, Hash, Activity, Award, Flame, Sparkles, Target, Trophy } from 'lucide-react';
import './App.css';
import AdminDashboard from './components/AdminDashboard';
import QuestMap from './components/QuestMap';
import Grainient from './components/Grainient';
import StudentProfilePage from './components/StudentProfilePage';
import Leaderboard from './components/Leaderboard';

// Admin emails with full access
const ADMIN_EMAILS = [
  "tazchikibadr@gmail.com",
  "kebyassir@gmail.com",
].map((email) => String(email || '').trim().toLowerCase());
const isAdminEmail = (email) => ADMIN_EMAILS.includes(String(email || '').trim().toLowerCase());
const TERMS_VERSION = 'v2';
const PHASE_LABELS = {
  waiting_for_push: 'Waiting for code push',
  code_submitted_waiting_for_itch: 'Waiting for Itch link',
  waiting_for_peer_reviews: 'Waiting for peer reviews',
  validated: 'Validated'
};
const PHASE_TONES = {
  validated: 'good',
  waiting_for_push: 'warn',
  code_submitted_waiting_for_itch: 'warn',
  waiting_for_peer_reviews: 'warn'
};
const DEFAULT_DESTINY_REWARD = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

const formatDisplayDate = (value) => {
  if (!value) return '';
  try {
    if (value?.toDate) {
      return value.toDate().toLocaleString();
    }
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toLocaleString();
  } catch {
    return '';
  }
  return '';
};

const toMillis = (value) => {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (value?.toMillis) return value.toMillis();
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const normalizeIdValue = (value) => String(value || '').trim();
const normalizeProjectKey = (value) => normalizeIdValue(value).toUpperCase();

function App() {
  // Auth state
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [adminPermissions, setAdminPermissions] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [selectedNotificationIds, setSelectedNotificationIds] = useState([]);
  const [userFullName, setUserFullName] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [termsChecked, setTermsChecked] = useState(false);
  const [showCommunity, setShowCommunity] = useState(false);
  const [communityMessages, setCommunityMessages] = useState([]);
  const [communityInput, setCommunityInput] = useState('');
  const [communitySending, setCommunitySending] = useState(false);
  const [communityChannels, setCommunityChannels] = useState([]);
  const [selectedChannelId, setSelectedChannelId] = useState('');
  const [channelFormOpen, setChannelFormOpen] = useState(false);
  const [channelName, setChannelName] = useState('');
  const [channelSaving, setChannelSaving] = useState(false);
  const [dragChannelId, setDragChannelId] = useState('');
  const [dragOverChannelId, setDragOverChannelId] = useState('');
  const [communityDisplayName, setCommunityDisplayName] = useState('');
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editingText, setEditingText] = useState('');
  const [messageActionId, setMessageActionId] = useState(null);
  const communityEndRef = useRef(null);
  const [showStatusPanel, setShowStatusPanel] = useState(false);
  const [studentDiscordId, setStudentDiscordId] = useState('');
  const [studentRecord, setStudentRecord] = useState(null);
  const [studentSubmissions, setStudentSubmissions] = useState([]);
  const [studentLoading, setStudentLoading] = useState(false);
  const [studentError, setStudentError] = useState('');
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [allStudents, setAllStudents] = useState([]);

  // Projects state
  const [projects, setProjects] = useState([]);
  const [selectedProject, setSelectedProject] = useState(null);
  const [centerTrigger, setCenterTrigger] = useState(0);
  const resolvedSelectedProject = useMemo(() => {
    if (!selectedProject) return null;
    const id = String(selectedProject.id || '').trim();
    const fallbackSubject = id ? `/subjects/${id}.jpg` : '';
    const imageUrl = selectedProject.imageUrl || fallbackSubject;
    const downloadUrl = selectedProject.downloadUrl || imageUrl || fallbackSubject;
    const rewardRaw = Number(selectedProject.destinyReward);
    const destinyReward = Number.isFinite(rewardRaw)
      ? Math.max(0, Math.trunc(rewardRaw))
      : DEFAULT_DESTINY_REWARD;
    return {
      ...selectedProject,
      imageUrl,
      downloadUrl,
      destinyReward,
      description: String(selectedProject.description || '').trim(),
    };
  }, [selectedProject]);

  const [readNotifications, setReadNotifications] = useState(() => new Set());
  const notifReadKey = useMemo(() => {
    const email = String(user?.email || '').trim().toLowerCase();
    return email ? `pixel:readNotifications:${email}` : '';
  }, [user?.email]);

  useEffect(() => {
    if (!notifReadKey) {
      setReadNotifications(new Set());
      return;
    }
    try {
      const raw = JSON.parse(localStorage.getItem(notifReadKey) || '[]');
      setReadNotifications(new Set(Array.isArray(raw) ? raw : []));
    } catch {
      setReadNotifications(new Set());
    }
  }, [notifReadKey]);

  const markNotificationRead = (id) => {
    if (!notifReadKey) return;
    setReadNotifications((prev) => {
      const next = new Set(prev);
      next.add(id);
      localStorage.setItem(notifReadKey, JSON.stringify([...next]));
      return next;
    });
  };

  const unreadCount = useMemo(
    () => notifications.filter((n) => !readNotifications.has(n.id)).length,
    [notifications, readNotifications]
  );
  const latestSubmission = useMemo(
    () => (studentSubmissions.length > 0 ? studentSubmissions[0] : null),
    [studentSubmissions]
  );
  const latestPhase = String(latestSubmission?.phase || '').trim();
  const latestPhaseLabel = latestSubmission
    ? (PHASE_LABELS[latestPhase] || 'In progress')
    : 'No submissions yet';
  const latestPhaseTone = latestSubmission
    ? (PHASE_TONES[latestPhase] || 'neutral')
    : 'idle';
  const validatedProjectIds = useMemo(() => {
    const ids = new Set();
    const completed = Array.isArray(studentRecord?.projectsCompleted)
      ? studentRecord.projectsCompleted
      : (Array.isArray(studentRecord?.projects_completed) ? studentRecord.projects_completed : []);
    completed.forEach((projectId) => {
      const normalized = normalizeProjectKey(projectId);
      if (normalized) ids.add(normalized);
    });
    studentSubmissions.forEach((sub) => {
      const phase = String(sub?.phase || '').trim().toLowerCase();
      const status = String(sub?.status || '').trim().toLowerCase();
      if (phase === 'validated' || status === 'approved') {
        const projectId = normalizeProjectKey(sub?.projectId || sub?.project_id);
        if (projectId) ids.add(projectId);
      }
    });
    return Array.from(ids);
  }, [studentRecord?.projectsCompleted, studentRecord?.projects_completed, studentSubmissions]);

  const currentProjectId = useMemo(() => {
    const fromRecord = normalizeProjectKey(studentRecord?.currentProject);
    if (fromRecord) return fromRecord;
    const fromLatest = normalizeProjectKey(latestSubmission?.projectId);
    return fromLatest || '';
  }, [studentRecord?.currentProject, latestSubmission?.projectId]);

  const submissionWeekKeys = useMemo(() => {
    const weeks = new Set();
    studentSubmissions.forEach((sub) => {
      const createdAt = toMillis(sub?.createdAt);
      if (!createdAt) return;
      weeks.add(Math.floor(createdAt / WEEK_MS));
    });
    return Array.from(weeks).sort((a, b) => b - a);
  }, [studentSubmissions]);

  const weeklyStreak = useMemo(() => {
    if (submissionWeekKeys.length === 0) return 0;
    let streak = 1;
    for (let i = 1; i < submissionWeekKeys.length; i += 1) {
      if (submissionWeekKeys[i - 1] - submissionWeekKeys[i] === 1) {
        streak += 1;
      } else {
        break;
      }
    }
    return streak;
  }, [submissionWeekKeys]);

  const achievements = useMemo(() => {
    const items = [];
    const submissionCount = studentSubmissions.length;
    if (submissionCount > 0) {
      items.push({
        id: 'first-submission',
        title: 'First Submission',
        desc: 'Submitted your first project',
        tone: 'warm',
        icon: Sparkles
      });
    }
    if (validatedProjectIds.length >= 3) {
      items.push({
        id: 'triple-validated',
        title: '3 Validations',
        desc: 'Validated three projects',
        tone: 'good',
        icon: Award
      });
    }
    if (weeklyStreak >= 3) {
      items.push({
        id: 'weekly-streak',
        title: `${weeklyStreak}x Streak`,
        desc: 'Submitted in consecutive weeks',
        tone: 'hot',
        icon: Flame
      });
    }
    return items;
  }, [studentSubmissions.length, validatedProjectIds.length, weeklyStreak]);

  const selectedChannel = useMemo(
    () => communityChannels.find((c) => c.id === selectedChannelId) || null,
    [communityChannels, selectedChannelId]
  );

  const allNotificationsSelected = useMemo(
    () => notifications.length > 0 && selectedNotificationIds.length === notifications.length,
    [notifications, selectedNotificationIds]
  );

  useEffect(() => {
    if (!showNotifications || !isAdmin) {
      setSelectedNotificationIds([]);
      return;
    }
    if (notifications.length === 0) {
      setSelectedNotificationIds([]);
      return;
    }
    setSelectedNotificationIds((prev) => prev.filter((id) => notifications.some((n) => n.id === id)));
  }, [notifications, showNotifications, isAdmin]);

  const toggleNotificationSelection = (notifId) => {
    setSelectedNotificationIds((prev) => {
      if (prev.includes(notifId)) {
        return prev.filter((id) => id !== notifId);
      }
      return [...prev, notifId];
    });
  };

  const toggleSelectAllNotifications = () => {
    if (!isAdmin) return;
    if (notifications.length === 0) return;
    setSelectedNotificationIds(() => {
      if (allNotificationsSelected) return [];
      return notifications.map((n) => n.id);
    });
  };

  const canOpenAdmin = useMemo(() => {
    if (isAdmin) return true;
    if (!adminPermissions) return false;
    return Object.values(adminPermissions).some(Boolean);
  }, [adminPermissions, isAdmin]);

  const termsKey = useMemo(() => {
    const email = String(user?.email || '').trim().toLowerCase();
    if (!email) return '';
    return `pixel:termsAccepted:${TERMS_VERSION}:${email}`;
  }, [user?.email]);

  const termsContent = useMemo(() => ([
    {
      title: 'Agreement',
      items: [
        'This is the ALLOY MAP Club agreement for ALLOYERS.',
        'By accepting, you agree to follow these rules in club activities and submissions.'
      ]
    },
    {
      title: 'Copyright & Ownership (Strict)',
      items: [
        'No stolen or pirated assets, music, SFX, code, fonts, shaders, models, textures, or plugins.',
        'If you use third‑party assets, you must have a valid license/permission and follow attribution requirements.',
        'The club is not responsible for any copyright claims or problems caused by your use of music/assets.'
      ]
    },
    {
      title: 'Content Rules (Strict)',
      items: [
        'No nudity, sexual content, pornography, or fetish content.',
        'No hateful, racist, or discriminatory content or behavior.',
        'No harassment, threats, bullying, or targeted abuse.',
        'No extreme gore, self-harm content, or graphic violence.',
        'No malware, phishing, or anything that harms devices, accounts, or services.',
        'No doxxing or sharing private information (yours or others).'
      ]
    },
    {
      title: 'Neutral Club Space',
      items: [
        'Do not bring politics, religion, or race debates into club workspaces, projects, or submissions.',
        'Do not create content that promotes or attacks any religion, race, ethnicity, nationality, or group.'
      ]
    },
    {
      title: 'Integrity & Behavior',
      items: [
        'No cheating, plagiarism, or submitting work you did not create or have permission to use.',
        'Be respectful in feedback, reviews, and communication.',
        'Do not share private program materials, private channels content, or other students’ work without consent.'
      ]
    },
    {
      title: 'Enforcement',
      items: [
        'Club staff can reject submissions, remove content, or revoke ALLOYER access if rules are violated.',
        'Repeated or serious violations can result in removal from the program.'
      ]
    }
  ]), []);

  useEffect(() => {
    document.documentElement.dataset.theme = 'dark';
  }, []);


  async function handleLogin() {
    try {
      console.log('Starting Google sign in...');
      await signInWithPopup(auth, googleProvider);
      console.log('Sign in popup completed');
    } catch (error) {
      console.error('Login error:', error);
      if (error.code === 'auth/popup-closed-by-user') {
        console.log('User closed the popup');
      } else {
        alert(`Login failed: ${error.message}`);
      }
    }
  }


  const initializeProjects = async () => {
    const defaultProjects = [
      { id: 'MAP00', title: 'MAP00', subtitle: 'Start Here', status: 'available', order: 0, imageUrl: '/subjects/MAP00.jpg', downloadUrl: '/subjects/MAP00.pdf', mapX: 0, mapY: 0, cooldownDays: 0, cooldownTotalMinutes: 0 },
      { id: 'MAP01', title: 'MAP01', subtitle: 'The Basics', status: 'available', order: 0, imageUrl: '/subjects/MAP01.jpg', downloadUrl: '/subjects/MAP01.pdf', mapX: 0, mapY: 0, cooldownDays: 0, cooldownTotalMinutes: 0 },,
      { id: 'MAP02', title: 'MAP02', subtitle: 'Coming Soon', status: 'locked', order: 2, connectTo: 'MAP01', imageUrl: '/subjects/MAP02.jpg', downloadUrl: '/subjects/MAP02.jpg', mapX: 2, mapY: 0, cooldownDays: 0, cooldownTotalMinutes: 0 },
      { id: 'MAP03', title: 'MAP03', subtitle: 'Coming Soon', status: 'locked', order: 3, connectTo: 'MAP02', imageUrl: '/subjects/MAP03.jpg', downloadUrl: '/subjects/MAP03.jpg', mapX: 3, mapY: 0, cooldownDays: 0, cooldownTotalMinutes: 0 },
      { id: 'MAP04', title: 'MAP04', subtitle: 'Coming Soon', status: 'locked', order: 4, connectTo: 'MAP03', imageUrl: '/subjects/MAP04.jpg', downloadUrl: '/subjects/MAP04.jpg', mapX: 3, mapY: 1, cooldownDays: 0, cooldownTotalMinutes: 0 },
    ];

    for (const project of defaultProjects) {
      await setDoc(doc(db, 'projects', project.id), project);
    }
    setProjects(defaultProjects);
  };

  const loadProjects = useCallback(async () => {
    try {
      const projectsSnap = await getDocs(collection(db, 'projects'));
      if (projectsSnap.empty) {
        await initializeProjects();
      } else {
        const defaults = {
          MAP00: { imageUrl: '/subjects/MAP00.jpg', downloadUrl: '/subjects/MAP00.pdf', mapX: 0, mapY: 0 },
          MAP01: { imageUrl: '/subjects/MAP01.jpg', downloadUrl: '/subjects/MAP01.pdf', mapX: 1, mapY: 0 },
          MAP02: { imageUrl: '/subjects/MAP02.jpg', downloadUrl: '/subjects/MAP02.jpg', mapX: 2, mapY: 0 },
          MAP03: { imageUrl: '/subjects/MAP03.jpg', downloadUrl: '/subjects/MAP03.jpg', mapX: 3, mapY: 0 },
          MAP04: { imageUrl: '/subjects/MAP04.jpg', downloadUrl: '/subjects/MAP04.jpg', mapX: 3, mapY: 1 },
        };
        const projectsList = [];
        projectsSnap.forEach((doc) => {
          projectsList.push({ id: doc.id, ...doc.data() });
        });
        projectsList.sort((a, b) => a.order - b.order);
        for (const p of projectsList) {
          const d = defaults[p.id];
          const patch = {};
          if (d && (!p.imageUrl || p.mapX === undefined || p.mapY === undefined || p.downloadUrl === '/subjects/MAP00.jpg' || (p.id === 'MAP01' && p.downloadUrl === '/subjects/MAP01.jpg'))) {
            Object.assign(patch, d);
          }
          if (p.cooldownDays === undefined || p.cooldownDays === null) {
            patch.cooldownDays = 0;
          }
          if (p.cooldownTotalMinutes === undefined || p.cooldownTotalMinutes === null) {
            const safeDays = Number.isFinite(Number(p.cooldownDays)) ? Number(p.cooldownDays) : 0;
            patch.cooldownTotalMinutes = Math.round(safeDays * 24 * 60);
          }
          if (Object.keys(patch).length > 0) {
            await setDoc(doc(db, 'projects', p.id), { ...patch }, { merge: true });
            Object.assign(p, patch);
          }
        }
        const subjectChecks = await Promise.all(projectsList.map(async (p) => {
          const id = String(p.id || '').trim().toUpperCase();
          if (!id) return { id, ok: false };
          const url = `/subjects/${id}.jpg`;
          const res = await fetch(url, { method: 'HEAD', cache: 'no-store' }).catch(() => null);
          if (res && res.ok) return { id, ok: true };
          const res2 = await fetch(url, { method: 'GET', cache: 'no-store' }).catch(() => null);
          return { id, ok: Boolean(res2 && res2.ok) };
        }));
        const byOk = new Map(subjectChecks.map((x) => [x.id, x.ok]));
        const withSubject = projectsList.map((p) => {
          const id = String(p.id || '').trim().toUpperCase();
          const ok = byOk.get(id) === true;
          const cooldownDays = Number.isFinite(Number(p.cooldownDays)) ? Number(p.cooldownDays) : 0;
          const cooldownTotalMinutes = Number.isFinite(Number(p.cooldownTotalMinutes))
            ? Number(p.cooldownTotalMinutes)
            : Math.round(cooldownDays * 24 * 60);
          const base = { ...p, cooldownDays, cooldownTotalMinutes };
          if (!ok) return base;
          if (base.status) return base;
          return { ...base, status: 'available', subtitle: base.subtitle || 'READY' };
        });
        setProjects(withSubject);
      }
    } catch (error) {
      console.error('Error loading projects:', error);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    const defaults = {
      MAP00: { imageUrl: '/subjects/MAP00.jpg', downloadUrl: '/subjects/MAP00.pdf', mapX: 0, mapY: 0 },
      MAP01: { imageUrl: '/subjects/MAP01.jpg', downloadUrl: '/subjects/MAP01.pdf', mapX: 1, mapY: 0 },
      MAP02: { imageUrl: '/subjects/MAP02.jpg', downloadUrl: '/subjects/MAP02.jpg', mapX: 2, mapY: 0 },
      MAP03: { imageUrl: '/subjects/MAP03.jpg', downloadUrl: '/subjects/MAP03.jpg', mapX: 3, mapY: 0 },
      MAP04: { imageUrl: '/subjects/MAP04.jpg', downloadUrl: '/subjects/MAP04.jpg', mapX: 3, mapY: 1 },
    };
    const unsubscribe = onSnapshot(collection(db, 'projects'), (snapshot) => {
      const projectsList = [];
      snapshot.forEach((docSnap) => {
        projectsList.push({ id: docSnap.id, ...docSnap.data() });
      });
      projectsList.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
      const withDefaults = projectsList.map((p) => {
        const d = defaults[p.id];
        const base = { ...p };
        if (d) {
          if (!base.imageUrl) base.imageUrl = d.imageUrl;
          if (!base.downloadUrl || base.downloadUrl === '/subjects/MAP00.jpg' || (p.id === 'MAP01' && base.downloadUrl === '/subjects/MAP01.jpg')) base.downloadUrl = d.downloadUrl;
          if (base.mapX === undefined || base.mapX === null) base.mapX = d.mapX;
          if (base.mapY === undefined || base.mapY === null) base.mapY = d.mapY;
        }
        const cooldownDays = Number.isFinite(Number(base.cooldownDays)) ? Number(base.cooldownDays) : 0;
        const cooldownTotalMinutes = Number.isFinite(Number(base.cooldownTotalMinutes))
          ? Number(base.cooldownTotalMinutes)
          : Math.round(cooldownDays * 24 * 60);
        return { ...base, cooldownDays, cooldownTotalMinutes };
      });
      setProjects(withDefaults);
    });
    return () => unsubscribe();
  }, [user]);


  // Check auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      console.log('Auth state changed:', currentUser?.email || 'No user');

      if (currentUser) {
        try {
          // Check if user is allowed
          console.log('Checking authorization for:', currentUser.email);
          console.log('Admin emails:', ADMIN_EMAILS);

          const userDoc = await getDoc(doc(db, 'allowedUsers', currentUser.email));
          const isAllowed = userDoc.exists() || isAdminEmail(currentUser.email);
          const docIsAdmin = userDoc.exists() ? userDoc.data()?.isAdmin === true : false;

          console.log('User document exists:', userDoc.exists());
          console.log('Is admin:', isAdminEmail(currentUser.email));
          console.log('Is allowed:', isAllowed);

          if (isAllowed) {
            setUser(currentUser);
            const admin = isAdminEmail(currentUser.email) || docIsAdmin;
            setIsAdmin(admin);
            setAdminPermissions(userDoc.exists() ? (userDoc.data()?.permissions || {}) : {});
            const fullName = String(
              userDoc.data()?.fullName ||
              currentUser.displayName || ''
            ).trim();
            setUserFullName(fullName);
            const discordId = String(userDoc.data()?.discordId || '').trim();
            setStudentDiscordId(discordId);
            const profileName = String(
              userDoc.data()?.discordName ||
              userDoc.data()?.displayName ||
              currentUser.displayName ||
              currentUser.email || ''
            ).trim();
            setCommunityDisplayName(profileName);
            setAccessDenied(false);
            const email = String(currentUser.email || '').trim().toLowerCase();
            const key = email ? `pixel:termsAccepted:${TERMS_VERSION}:${email}` : '';
            const localAccepted = key ? localStorage.getItem(key) === '1' : false;
            let remoteAccepted = false;
            if (email) {
              try {
                const termsDoc = await getDoc(doc(db, 'userAgreements', email));
                const version = String(termsDoc.data()?.termsAcceptedVersion || '').trim();
                remoteAccepted = termsDoc.exists() && version === TERMS_VERSION;
                if (!remoteAccepted && localAccepted) {
                  await setDoc(
                    doc(db, 'userAgreements', email),
                    { termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: Timestamp.now() },
                    { merge: true }
                  );
                  remoteAccepted = true;
                }
              } catch (error) {
                console.warn('Failed to load terms acceptance:', error);
              }
            }
            const accepted = remoteAccepted || localAccepted;
            setTermsAccepted(accepted);
            setShowTerms(!accepted);
            setTermsChecked(false);
            if (!accepted) setShowAdmin(false);
            await loadProjects();
            console.log('User logged in successfully');
          } else {
            console.log('Access denied - user not authorized');
            setAccessDenied(true);
            setUser(null);
            setCommunityDisplayName('');
            setUserFullName('');
            setStudentDiscordId('');
          }
        } catch (error) {
          console.error('Error checking user authorization:', error);
          // If there's an error but user is admin, allow them in anyway
          if (isAdminEmail(currentUser.email)) {
            console.log('Admin login despite error');
            setUser(currentUser);
            setIsAdmin(true);
            setAdminPermissions({});
            const fullName = String(currentUser.displayName || '').trim();
            setUserFullName(fullName);
            const profileName = String(currentUser.displayName || currentUser.email || '').trim();
            setCommunityDisplayName(profileName);
            setAccessDenied(false);
            setStudentDiscordId('');
            const email = String(currentUser.email || '').trim().toLowerCase();
            const key = email ? `pixel:termsAccepted:${TERMS_VERSION}:${email}` : '';
            const localAccepted = key ? localStorage.getItem(key) === '1' : false;
            let remoteAccepted = false;
            if (email) {
              try {
                const termsDoc = await getDoc(doc(db, 'userAgreements', email));
                const version = String(termsDoc.data()?.termsAcceptedVersion || '').trim();
                remoteAccepted = termsDoc.exists() && version === TERMS_VERSION;
                if (!remoteAccepted && localAccepted) {
                  await setDoc(
                    doc(db, 'userAgreements', email),
                    { termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: Timestamp.now() },
                    { merge: true }
                  );
                  remoteAccepted = true;
                }
              } catch (error) {
                console.warn('Failed to load terms acceptance:', error);
              }
            }
            const accepted = remoteAccepted || localAccepted;
            setTermsAccepted(accepted);
            setShowTerms(!accepted);
            setTermsChecked(false);
            if (!accepted) setShowAdmin(false);
            await loadProjects();
          }
        }
      } else {
        console.log('No user - logged out');
        setUser(null);
        setAccessDenied(false);
        setAdminPermissions(null);
        setCommunityDisplayName('');
        setUserFullName('');
        setStudentDiscordId('');
        setTermsAccepted(false);
        setShowTerms(false);
        setTermsChecked(false);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, [loadProjects]);

  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'notifications'), limit(100));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        list.push({
          id: docSnap.id,
          ...data,
          _sortTime: data.createdAt?.toMillis?.() || 0
        });
      });
      list.sort((a, b) => (b._sortTime || 0) - (a._sortTime || 0));
      setNotifications(list.filter(n => n.active !== false));
    });
    return () => unsubscribe();
  }, [user]);

  useEffect(() => {
    if (!user) {
      setStudentRecord(null);
      setStudentSubmissions([]);
      setStudentError('');
      setStudentLoading(false);
      return;
    }
    const discordId = String(studentDiscordId || '').trim();
    if (!discordId) {
      setStudentRecord(null);
      setStudentSubmissions([]);
      setStudentError('');
      setStudentLoading(false);
      return;
    }
    setStudentLoading(true);
    setStudentError('');

    const studentRef = doc(db, 'students', discordId);
    const unsubscribeStudent = onSnapshot(
      studentRef,
      (snapshot) => {
        setStudentRecord(snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null);
        setStudentLoading(false);
      },
      (err) => {
        console.error('Error fetching student record:', err);
        setStudentError('Could not load student profile.');
        setStudentLoading(false);
      }
    );

    const submissionsQuery = query(
      collection(db, 'submissions'),
      where('userIdStr', '==', discordId),
      limit(200)
    );
    const unsubscribeSubmissions = onSnapshot(
      submissionsQuery,
      (snapshot) => {
        const list = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          const submissionUserId = normalizeIdValue(
            data?.userIdStr ?? data?.user_id ?? data?.userId
          );
          if (submissionUserId && submissionUserId !== discordId) {
            return;
          }
          const createdAt = data?.createdAt ?? data?.created_at ?? data?.submittedAt ?? data?.submitted_at ?? null;
          const syncedMs = data?.syncedAt?.toMillis?.() || 0;
          const createdMs = createdAt?.toMillis?.() || Date.parse(createdAt || '') || 0;
          list.push({
            id: docSnap.id,
            ...data,
            userIdStr: submissionUserId,
            projectId: normalizeIdValue(data?.projectId ?? data?.project_id),
            repoUrl: data?.repoUrl ?? data?.repo_url,
            itchUrl: data?.itchUrl ?? data?.itch_url,
            status: normalizeIdValue(data?.status ?? data?.submission_status),
            phase: normalizeIdValue(data?.phase ?? data?.submission_phase),
            createdAt,
            _sortTime: syncedMs || createdMs || Date.now()
          });
        });
        list.sort((a, b) => (b._sortTime || 0) - (a._sortTime || 0));
        setStudentSubmissions(list);
      },
      (err) => {
        console.error('Error fetching submissions:', err);
      }
    );

    return () => {
      unsubscribeStudent();
      unsubscribeSubmissions();
    };
  }, [user, studentDiscordId]);

  useEffect(() => {
    if (!user || !showCommunity || !termsAccepted) return;
    const q = query(collection(db, 'communityChannels'), limit(200));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        list.push({ id: docSnap.id, ...docSnap.data() });
      });
      list.sort((a, b) => {
        const aOrder = Number.isFinite(Number(a.order)) ? Number(a.order) : Number.POSITIVE_INFINITY;
        const bOrder = Number.isFinite(Number(b.order)) ? Number(b.order) : Number.POSITIVE_INFINITY;
        if (aOrder !== bOrder) return aOrder - bOrder;
        return String(a.name || '').localeCompare(String(b.name || ''));
      });
      setCommunityChannels(list);
    });
    return () => unsubscribe();
  }, [user, showCommunity, termsAccepted]);

  useEffect(() => {
    if (!showCommunity) return;
    if (communityChannels.length === 0) {
      setSelectedChannelId('');
      return;
    }
    if (!selectedChannelId || !communityChannels.some((c) => c.id === selectedChannelId)) {
      setSelectedChannelId(communityChannels[0].id);
    }
  }, [communityChannels, selectedChannelId, showCommunity]);

  useEffect(() => {
    if (!user || !showCommunity || !termsAccepted) return;
    if (!selectedChannelId) {
      setCommunityMessages([]);
      return;
    }
    const q = query(
      collection(db, 'communityMessages'),
      where('channelId', '==', selectedChannelId),
      limit(200)
    );
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const list = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        list.push({
          id: docSnap.id,
          ...data,
          _sortTime: data.createdAt?.toMillis?.() || 0
        });
      });
      list.sort((a, b) => (a._sortTime || 0) - (b._sortTime || 0));
      setCommunityMessages(list);
    });
    return () => unsubscribe();
  }, [user, showCommunity, termsAccepted, selectedChannelId]);

  useEffect(() => {
    if (!showCommunity) return;
    const t = window.setTimeout(() => {
      communityEndRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
    }, 0);
    return () => window.clearTimeout(t);
  }, [communityMessages, showCommunity]);

  // Fetch all students for leaderboard
  useEffect(() => {
    if (!showLeaderboard) return;

    const unsubscribe = onSnapshot(
      collection(db, 'students'),
      (snapshot) => {
        const students = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        }));
        setAllStudents(students);
      },
      (error) => {
        console.error('Error fetching students:', error);
        setAllStudents([]);
      }
    );

    return () => unsubscribe();
  }, [showLeaderboard]);

  // Logout
  const handleLogout = async () => {
    await signOut(auth);
    sessionStorage.removeItem('introShown'); // Clear intro flag
    setUser(null);
    setIsAdmin(false);
    setShowAdmin(false);
    setAdminPermissions(null);
    setTermsAccepted(false);
    setShowTerms(false);
    setTermsChecked(false);
    setShowCommunity(false);
    setCommunityMessages([]);
    setCommunityInput('');
    setCommunitySending(false);
    setCommunityChannels([]);
    setSelectedChannelId('');
    setChannelFormOpen(false);
    setChannelName('');
    setChannelSaving(false);
    setDragChannelId('');
    setDragOverChannelId('');
    setCommunityDisplayName('');
    setEditingMessageId(null);
    setEditingText('');
    setMessageActionId(null);
    setStudentDiscordId('');
    setStudentRecord(null);
    setStudentSubmissions([]);
    setStudentLoading(false);
    setStudentError('');
  };

  const handleAcceptTerms = async () => {
    if (!termsKey) return;
    localStorage.setItem(termsKey, '1');
    localStorage.setItem(`${termsKey}:at`, String(Date.now()));
    setTermsAccepted(true);
    setShowAdmin(false);
    setShowTerms(false);
    setTermsChecked(false);
    const email = String(user?.email || '').trim().toLowerCase();
    if (!email) return;
    try {
      await setDoc(
        doc(db, 'userAgreements', email),
        { termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: Timestamp.now() },
        { merge: true }
      );
    } catch (error) {
      console.warn('Failed to record terms acceptance:', error);
    }
  };

  // Download handler
  const handleDownload = (project) => {
    const link = document.createElement('a');
    link.href = project.downloadUrl;

    let ext = 'jpg';
    if (project.downloadUrl) {
      const parts = project.downloadUrl.split('.');
      if (parts.length > 1) {
        ext = parts.pop().split('?')[0].split('#')[0];
      }
    }

    link.download = `${project.id}.${ext}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setSelectedProject(null);
  };

  const handleUpdateStudentInfo = async (githubUsername, itchUsername) => {
    if (!studentDiscordId) throw new Error('Student Discord ID not found');

    try {
      await updateDoc(doc(db, 'students', studentDiscordId), {
        githubUsername: String(githubUsername || '').trim(),
        itchUsername: String(itchUsername || '').trim(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      console.error('Error updating student info:', error);
      throw new Error(error.message || 'Failed to update profile');
    }
  };

  const makeChannelSlug = (value) => {
    return String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '');
  };

  const getChannelOrder = (channel, fallback = 0) => {
    const order = Number(channel?.order);
    return Number.isFinite(order) ? order : fallback;
  };

  const addCommunityChannel = async () => {
    if (!isAdmin || !user) return;
    const name = String(channelName || '').trim();
    if (!name) return;
    const slug = makeChannelSlug(name) || 'channel';
    const exists = communityChannels.some((channel) => {
      return String(channel.slug || '').toLowerCase() === slug ||
        String(channel.name || '').trim().toLowerCase() === name.toLowerCase();
    });
    if (exists) {
      alert('Channel already exists.');
      return;
    }

    try {
      setChannelSaving(true);
      const maxOrder = communityChannels.reduce((max, channel, index) => {
        return Math.max(max, getChannelOrder(channel, index));
      }, -1);
      const docRef = await addDoc(collection(db, 'communityChannels'), {
        name,
        slug,
        order: maxOrder + 1,
        createdAt: Timestamp.now(),
        createdBy: String(user.email || '')
      });
      setChannelName('');
      setChannelFormOpen(false);
      setSelectedChannelId(docRef.id);
    } catch (error) {
      alert(`Failed to add channel: ${error?.message || String(error)}`);
    } finally {
      setChannelSaving(false);
    }
  };

  const normalizeChannelOrder = async (channels) => {
    if (!isAdmin) return;
    const ordered = channels.slice().sort((a, b) => {
      const aOrder = Number.isFinite(Number(a.order)) ? Number(a.order) : Number.POSITIVE_INFINITY;
      const bOrder = Number.isFinite(Number(b.order)) ? Number(b.order) : Number.POSITIVE_INFINITY;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    const updates = ordered
      .map((channel, index) => {
        const order = Number(channel.order);
        if (Number.isFinite(order) && order === index) return null;
        return updateDoc(doc(db, 'communityChannels', channel.id), { order: index });
      })
      .filter(Boolean);
    if (updates.length > 0) {
      await Promise.all(updates);
    }
  };

  const reorderCommunityChannels = async (draggedId, targetId) => {
    if (!isAdmin) return;
    const ordered = communityChannels.slice().sort((a, b) => {
      const aOrder = Number.isFinite(Number(a.order)) ? Number(a.order) : Number.POSITIVE_INFINITY;
      const bOrder = Number.isFinite(Number(b.order)) ? Number(b.order) : Number.POSITIVE_INFINITY;
      if (aOrder !== bOrder) return aOrder - bOrder;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
    const fromIndex = ordered.findIndex((channel) => channel.id === draggedId);
    const toIndex = ordered.findIndex((channel) => channel.id === targetId);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    const next = ordered.slice();
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    try {
      await Promise.all(
        next.map((channel, index) => updateDoc(doc(db, 'communityChannels', channel.id), { order: index }))
      );
    } catch (error) {
      alert(`Failed to reorder channel: ${error?.message || String(error)}`);
    }
  };

  const handleChannelDragStart = (event, channelId) => {
    if (!isAdmin) return;
    setDragChannelId(channelId);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', channelId);
  };

  const handleChannelDragOver = (event, channelId) => {
    if (!isAdmin) return;
    event.preventDefault();
    if (channelId !== dragOverChannelId) {
      setDragOverChannelId(channelId);
    }
  };

  const handleChannelDrop = async (event, channelId) => {
    if (!isAdmin) return;
    event.preventDefault();
    const draggedId = dragChannelId || event.dataTransfer.getData('text/plain');
    if (!draggedId || draggedId === channelId) {
      setDragChannelId('');
      setDragOverChannelId('');
      return;
    }
    await reorderCommunityChannels(draggedId, channelId);
    setDragChannelId('');
    setDragOverChannelId('');
  };

  const handleChannelDragEnd = () => {
    setDragChannelId('');
    setDragOverChannelId('');
  };

  const removeCommunityChannel = async (channel) => {
    if (!isAdmin) return;
    const ok = window.confirm(`Remove #${channel?.name || 'channel'}?`);
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'communityChannels', channel.id));
      const remaining = communityChannels.filter((c) => c.id !== channel.id);
      await normalizeChannelOrder(remaining);
      if (selectedChannelId === channel.id) {
        setSelectedChannelId(remaining[0]?.id || '');
      }
    } catch (error) {
      alert(`Failed to remove channel: ${error?.message || String(error)}`);
    }
  };

  const sendCommunityMessage = async () => {
    if (!user || !termsAccepted) return;
    const text = String(communityInput || '').trim();
    if (!text) return;
    if (text.length > 600) return;
    if (!selectedChannelId) {
      alert('Select a channel before sending a message.');
      return;
    }
    try {
      setCommunitySending(true);
      await addDoc(collection(db, 'communityMessages'), {
        text,
        authorEmail: String(user.email || ''),
        authorName: String(communityDisplayName || user.displayName || ''),
        channelId: selectedChannelId,
        createdAt: Timestamp.now()
      });
      setCommunityInput('');
    } catch (error) {
      alert(`Failed to send message: ${error?.message || String(error)}`);
    } finally {
      setCommunitySending(false);
    }
  };

  const startEditMessage = (message) => {
    setEditingMessageId(message.id);
    setEditingText(String(message.text || ''));
    setMessageActionId(null);
  };

  const cancelEditMessage = () => {
    setEditingMessageId(null);
    setEditingText('');
  };

  const saveEditMessage = async (message) => {
    if (!user || !termsAccepted) return;
    const text = String(editingText || '').trim();
    if (!text) return;
    if (text.length > 600) return;
    try {
      await updateDoc(doc(db, 'communityMessages', message.id), {
        text,
        editedAt: Timestamp.now()
      });
      setEditingMessageId(null);
      setEditingText('');
    } catch (error) {
      alert(`Failed to edit message: ${error?.message || String(error)}`);
    }
  };

  const removeMessage = async (message) => {
    if (!user || !termsAccepted) return;
    try {
      await deleteDoc(doc(db, 'communityMessages', message.id));
      setMessageActionId(null);
      if (editingMessageId === message.id) {
        setEditingMessageId(null);
        setEditingText('');
      }
    } catch (error) {
      alert(`Failed to delete message: ${error?.message || String(error)}`);
    }
  };

  const removeNotification = async (notifId) => {
    if (!isAdmin) return;
    const ok = window.confirm('Remove this notification for everyone?');
    if (!ok) return;
    try {
      await updateDoc(doc(db, 'notifications', notifId), { active: false });
      setSelectedNotificationIds((prev) => prev.filter((id) => id !== notifId));
    } catch (error) {
      alert(`Failed to remove notification: ${error?.message || String(error)}`);
    }
  };

  const removeSelectedNotifications = async () => {
    if (!isAdmin) return;
    if (selectedNotificationIds.length === 0) return;
    const count = selectedNotificationIds.length;
    const ok = window.confirm(`Remove ${count} notification${count === 1 ? '' : 's'} for everyone?`);
    if (!ok) return;
    try {
      await Promise.all(
        selectedNotificationIds.map((notifId) => updateDoc(doc(db, 'notifications', notifId), { active: false }))
      );
      setSelectedNotificationIds([]);
    } catch (error) {
      alert(`Failed to remove notifications: ${error?.message || String(error)}`);
    }
  };

  const markAllNotificationsRead = () => {
    if (!notifReadKey) return;
    const ids = notifications.map((n) => n.id);
    setReadNotifications(new Set(ids));
    localStorage.setItem(notifReadKey, JSON.stringify(ids));
  };

  // Loading screen
  if (loading) {
    return (
      <div className="loading-screen">
        <div className="loading-spinner"></div>
        <p>Loading...</p>
      </div>
    );
  }

  // Access denied screen
  if (accessDenied) {
    return (
      <div className="access-denied">
        <Shield size={64} />
        <h1>Access Denied</h1>
        <p>Your account is not authorized to access this content.</p>
        <p className="email-info">Contact admin to get access.</p>
        <button onClick={() => { setAccessDenied(false); signOut(auth); }}>
          Try Different Account
        </button>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="login-screen">
        <div className="login-bg">
          <Grainient
            color1="#0d0d0d"
            color2="#f52e2e"
            color3="#cfc9c9"
            timeSpeed={0.25}
            colorBalance={0}
            warpStrength={1}
            warpFrequency={5}
            warpSpeed={2}
            warpAmplitude={50}
            blendAngle={0}
            blendSoftness={0.05}
            rotationAmount={500}
            noiseScale={2}
            grainAmount={0.1}
            grainScale={2}
            grainAnimated={false}
            contrast={1.5}
            gamma={1}
            saturation={1}
            centerX={0}
            centerY={0}
            zoom={0.9}
          />
        </div>
        <div className="login-card">
          <div className="login-brand">
            <div className="login-title">ALLOY</div>
            <div className="login-sub">Sign in to continue</div>
          </div>
          <button className="login-btn" onClick={handleLogin}>Continue with Google</button>
        </div>
      </div>
    );
  }

  // Admin panel
  if (showAdmin && canOpenAdmin && termsAccepted) {
    return (
      <AdminDashboard
        projects={projects}
        onBack={() => setShowAdmin(false)}
        onRefresh={loadProjects}
        permissions={isAdmin ? null : (adminPermissions || {})}
        isSuperAdmin={isAdmin}
      />
    );
  }

  // Main roadmap
  return (
    <div className="app">
      {/* Background */}
      <div className="background">
        <div className="bg-gradient"></div>
      </div>

      {/* Top bar */}
      <div className="top-bar">
        <div className="user-info">
          <img src="/map_logo.png" alt="MAP Logo" className="map-logo" />
        </div>
        <div className="top-actions">
          <button
            className={`admin-btn terms-btn ${termsAccepted ? 'terms-accepted' : 'terms-required'}`}
            onClick={() => setShowTerms(true)}
            title={termsAccepted ? 'Rules accepted' : 'You must accept the rules'}
            aria-label="Agreement"
          >
            {termsAccepted ? <CheckCircle2 size={16} /> : <FileText size={16} />}
            <span className="btn-text">Agreement</span>
          </button>
          <button
            className="admin-btn"
            onClick={() => {
              if (!termsAccepted) {
                setShowTerms(true);
                return;
              }
              setShowCommunity(true);
            }}
            title={termsAccepted ? 'Community chat' : 'Accept agreement to continue'}
            aria-label="Community"
          >
            <MessageSquare size={16} />
            <span className="btn-text">Community</span>
          </button>
          <button
            className={`admin-btn status-btn ${showStatusPanel ? 'active' : ''}`}
            onClick={() => setShowStatusPanel((prev) => !prev)}
            title="Student status"
            aria-label="Student status"
          >
            <Activity size={16} />
            <span className="btn-text">Status</span>
          </button>
          <button
            className="admin-btn"
            onClick={() => setShowLeaderboard(true)}
            title="Leaderboard"
            aria-label="Leaderboard"
          >
            <Trophy size={16} />
            <span className="btn-text">Leaderboard</span>
          </button>
          <button
            className="admin-btn"
            onClick={() => {
              setShowNotifications(true);
            }}
            title="Notifications"
            aria-label="Notifications"
          >
            <Bell size={16} />
            {unreadCount > 0 && <span className="notif-badge">{unreadCount}</span>}
          </button>
          {canOpenAdmin && (
            <button
              className="admin-btn"
              onClick={() => {
                if (!termsAccepted) {
                  setShowTerms(true);
                  return;
                }
                setShowAdmin(true);
              }}
              title="Admin"
              aria-label="Admin"
            >
              <Settings size={16} />
              <span className="btn-text">Admin</span>
            </button>
          )}
          <button className="logout-btn" onClick={handleLogout} title="Log out" aria-label="Log out">
            <LogOut size={16} />
          </button>
        </div>
      </div>

      {showStatusPanel && (
        <StudentProfilePage
          studentRecord={studentRecord}
          studentDiscordId={studentDiscordId}
          studentLoading={studentLoading}
          studentError={studentError}
          userFullName={userFullName}
          user={user}
          latestSubmission={latestSubmission}
          latestPhaseLabel={latestPhaseLabel}
          latestPhaseTone={latestPhaseTone}
          studentSubmissions={studentSubmissions}
          achievements={achievements}
          PHASE_LABELS={PHASE_LABELS}
          PHASE_TONES={PHASE_TONES}
          formatDisplayDate={formatDisplayDate}
          onClose={() => setShowStatusPanel(false)}
          onUpdateStudentInfo={handleUpdateStudentInfo}
        />
      )}

      {showLeaderboard && (
        <Leaderboard
          students={allStudents}
          onClose={() => setShowLeaderboard(false)}
        />
      )}

      <QuestMap
        projects={projects}
        validatedProjectIds={validatedProjectIds}
        centerProjectId={currentProjectId}
        centerTrigger={centerTrigger}
        defaultDestinyReward={DEFAULT_DESTINY_REWARD}
        onSelect={(project) => {
          if (project.status === 'available') {
            setSelectedProject(project);
          }
        }}
      />

      <div className="map-controls">
        <button
          className="map-center-btn"
          onClick={() => setCenterTrigger((prev) => prev + 1)}
          disabled={!currentProjectId}
          aria-label="Center on current project"
          title="Center on current project"
        >
          <Target size={16} />
          Center on current project
        </button>
      </div>

      {/* Download Modal */}
      {resolvedSelectedProject && (
        <div className="modal-overlay" onClick={() => setSelectedProject(null)}>
          <div className="modal modal-project" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header modal-header-row">
              <div className="modal-icon">
                <span>{resolvedSelectedProject.id}</span>
              </div>
              <div className="modal-title-stack">
                <h2>{resolvedSelectedProject.title}</h2>
                <p>{resolvedSelectedProject.subtitle}</p>
              </div>
              <button className="modal-close-inline" onClick={() => setSelectedProject(null)} aria-label="Close">
                <X size={20} />
              </button>
            </div>

            <div className="modal-body">
              <div className="project-modal">
                <div className="project-modal-left">
                  <button className="download-btn" onClick={() => handleDownload(resolvedSelectedProject)}>
                    <Download size={20} />
                    <span>Download File</span>
                  </button>
                  <span className="file-info">Document • Ready to download</span>
                </div>
                <div className="project-modal-right">
                  {resolvedSelectedProject.description ? (
                    <div className="project-desc">{resolvedSelectedProject.description}</div>
                  ) : (
                    <div className="project-desc project-desc--muted">No description yet.</div>
                  )}
                  <div className="project-reward">
                    <span className="project-reward-label">Destiny reward</span>
                    <span className="project-reward-value">{resolvedSelectedProject.destinyReward}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {showNotifications && (
        <div className="modal-overlay" onClick={() => setShowNotifications(false)}>
          <div className="modal modal-notif" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header modal-header-row">
              <div className="modal-icon">
                <Bell size={18} />
              </div>
              <div className="modal-title-stack">
                <h2>PIXEL Updates</h2>
                <p>Announcements and changes from the team</p>
              </div>
              <div className="modal-header-actions">
                {isAdmin && (
                  <button
                    className="notif-select-all"
                    onClick={toggleSelectAllNotifications}
                    disabled={notifications.length === 0}
                  >
                    {allNotificationsSelected ? 'Clear Selection' : 'Select All'}
                  </button>
                )}
                {isAdmin && (
                  <button
                    className="notif-remove-selected"
                    onClick={removeSelectedNotifications}
                    disabled={selectedNotificationIds.length === 0}
                  >
                    Remove Selected{selectedNotificationIds.length > 0 ? ` (${selectedNotificationIds.length})` : ''}
                  </button>
                )}
                <button
                  className="notif-mark-all"
                  onClick={markAllNotificationsRead}
                  disabled={unreadCount === 0}
                >
                  Mark all read
                </button>
                <button className="modal-close-inline" onClick={() => setShowNotifications(false)} aria-label="Close">
                  <X size={20} />
                </button>
              </div>
            </div>
            <div className="modal-body">
              {notifications.length === 0 ? (
                <div className="empty-state-inline">No notifications yet</div>
              ) : (
                <div className="notif-list">
                  {notifications.map((n) => {
                    const isRead = readNotifications.has(n.id);
                    const isSelected = selectedNotificationIds.includes(n.id);
                    return (
                    <div key={n.id} className={`notif-item ${isRead ? 'is-read' : ''} ${isSelected ? 'selected' : ''}`}>
                      <div className="notif-title">{n.title || 'Update'}</div>
                      <div className="notif-body">{n.body || ''}</div>
                      <div className="notif-time">{n.createdAt?.toDate?.()?.toLocaleString?.() || ''}</div>
                      <div className="notif-actions">
                        {isAdmin && (
                          <button
                            className={`notif-action select ${isSelected ? 'active' : ''}`}
                            onClick={() => toggleNotificationSelection(n.id)}
                            title={isSelected ? 'Deselect notification' : 'Select notification'}
                            aria-label={isSelected ? 'Deselect notification' : 'Select notification'}
                          >
                            {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                          </button>
                        )}
                        <button
                          className={`notif-action ${isRead ? 'is-read' : ''}`}
                          onClick={() => markNotificationRead(n.id)}
                          title="Mark as read"
                          aria-label="Mark as read"
                          disabled={isRead}
                        >
                          <Check size={14} />
                        </button>
                        {isAdmin && (
                          <button
                            className="notif-action danger"
                            onClick={() => removeNotification(n.id)}
                            title="Remove notification"
                            aria-label="Remove notification"
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showCommunity && (
        <div className="community-page">
          <aside className="community-sidebar">
            <div className="community-brand">
              <div className="community-brand-icon">
                <MessageSquare size={18} />
              </div>
              <div className="community-brand-text">
                <span className="community-brand-title">ALLOY</span>
                <span className="community-brand-sub">Community</span>
              </div>
            </div>

            <div className="community-sidebar-section">
              <div className="community-section-header">
                <span>Channels</span>
                {isAdmin && (
                  <button
                    className="community-add-btn"
                    onClick={() => setChannelFormOpen((prev) => !prev)}
                    aria-label="Add channel"
                    title="Add channel"
                  >
                    <Plus size={14} />
                  </button>
                )}
              </div>

              {isAdmin && channelFormOpen && (
                <div className="community-channel-form">
                  <input
                    className="community-channel-input"
                    placeholder="new-channel"
                    value={channelName}
                    onChange={(e) => setChannelName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addCommunityChannel();
                      }
                    }}
                    maxLength={32}
                  />
                  <button
                    className="community-channel-save"
                    onClick={addCommunityChannel}
                    disabled={channelSaving || String(channelName || '').trim().length === 0}
                  >
                    Add
                  </button>
                </div>
              )}

              <div className="community-channel-list">
                {communityChannels.length === 0 ? (
                  <div className="community-empty">No channels yet</div>
                ) : (
                  communityChannels.map((channel) => (
                    <div
                      key={channel.id}
                      className={`community-channel-row ${selectedChannelId === channel.id ? 'active' : ''} ${dragChannelId === channel.id ? 'dragging' : ''} ${dragOverChannelId === channel.id ? 'drag-over' : ''} ${isAdmin ? 'draggable' : ''}`}
                      draggable={isAdmin}
                      onDragStart={(event) => handleChannelDragStart(event, channel.id)}
                      onDragOver={(event) => handleChannelDragOver(event, channel.id)}
                      onDrop={(event) => handleChannelDrop(event, channel.id)}
                      onDragEnd={handleChannelDragEnd}
                    >
                      <button
                        className="community-channel"
                        onClick={() => setSelectedChannelId(channel.id)}
                        draggable={false}
                      >
                        <Hash size={14} />
                        <span>{channel.name || 'channel'}</span>
                      </button>
                      {isAdmin && (
                        <div className="community-channel-actions">
                          <button
                            className="community-channel-action danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeCommunityChannel(channel);
                            }}
                            title="Remove channel"
                            aria-label="Remove channel"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="community-sidebar-footer">
              <div className="community-user">
                <span className="community-user-label">Signed in</span>
                <span className="community-user-email">{communityDisplayName || 'Set Discord name'}</span>
              </div>
            </div>
          </aside>

          <section className="community-main">
            <div className="community-topbar">
              <div className="community-top-left">
                <Hash size={16} />
                <span>{selectedChannel?.name || 'Community'}</span>
              </div>
              <div className="community-top-actions">
                <button
                  className="community-top-btn"
                  onClick={() => setShowCommunity(false)}
                  aria-label="Close"
                  title="Close"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="community-chat">
              <div className="community-messages">
                {communityChannels.length === 0 ? (
                  <div className="empty-state-inline">No channels yet</div>
                ) : communityMessages.length === 0 ? (
                  <div className="empty-state-inline">No messages yet</div>
                ) : (
                  communityMessages.map((m) => (
                    <div key={m.id} className={`community-row ${String(m.authorEmail || '') === String(user.email || '') ? 'is-own' : ''}`}>
                      <div className="community-bubble">
                        <div className="community-bubble-header">
                          <div className="community-author">
                            {String(m.authorEmail || '') === String(user.email || '') ? 'You' : (m.authorName || m.authorEmail || 'ALLOYER')}
                          </div>
                          <div className="community-meta-right">
                            <div className="community-time">
                              {m.createdAt?.toDate?.()?.toLocaleString?.() || ''}
                            </div>
                            {(String(m.authorEmail || '') === String(user.email || '') || isAdmin) && (
                              <button
                                className="community-action"
                                onClick={() => setMessageActionId((prev) => (prev === m.id ? null : m.id))}
                                aria-label="Actions"
                                title="Actions"
                              >
                                •••
                              </button>
                            )}
                          </div>
                        </div>

                        {editingMessageId === m.id ? (
                          <div className="community-edit">
                            <input
                              className="community-edit-input"
                              value={editingText}
                              onChange={(e) => setEditingText(e.target.value)}
                              maxLength={600}
                              autoFocus
                            />
                            <div className="community-edit-actions">
                              <button className="community-mini" onClick={cancelEditMessage} title="Cancel" aria-label="Cancel">
                                <X size={16} />
                              </button>
                              <button className="community-mini primary" onClick={() => saveEditMessage(m)} title="Save" aria-label="Save">
                                <Check size={16} />
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="community-text">{m.text || ''}</div>
                        )}

                        {m.editedAt && (
                          <div className="community-edited">edited</div>
                        )}

                        {messageActionId === m.id && editingMessageId !== m.id && (
                          <div className="community-menu">
                            <button className="community-menu-item" onClick={() => startEditMessage(m)}>
                              <Pencil size={16} />
                              Edit
                            </button>
                            <button
                              className="community-menu-item danger"
                              onClick={() => {
                                const ok = window.confirm('Delete this message?');
                                if (ok) removeMessage(m);
                              }}
                            >
                              <Trash2 size={16} />
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
                <div ref={communityEndRef} />
              </div>
              <div className="community-compose">
                <div className="community-compose-field">
                  <textarea
                    className="community-input"
                    placeholder={selectedChannel ? `Message #${selectedChannel.slug || selectedChannel.name}` : 'Select a channel'}
                    value={communityInput}
                    onChange={(e) => setCommunityInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        sendCommunityMessage();
                      }
                    }}
                    disabled={!termsAccepted || communitySending || !selectedChannelId}
                    rows={2}
                  />
                  <div className="community-compose-hint">Enter to send. Shift+Enter for a new line.</div>
                </div>
                <button
                  className="community-send"
                  onClick={sendCommunityMessage}
                  disabled={!termsAccepted || communitySending || String(communityInput || '').trim().length === 0 || !selectedChannelId}
                  aria-label="Send"
                  title="Send"
                >
                  <Send size={18} />
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {user && showTerms && (
        <div
          className="modal-overlay"
          onClick={() => {
            if (termsAccepted) setShowTerms(false);
          }}
        >
          <div className="modal modal-terms" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header modal-header-row">
              <div className="modal-icon">
                <FileText size={18} />
              </div>
              <div className="modal-title-stack">
                <h2>ALLOY MAP Agreement</h2>
                <p>{termsAccepted ? 'Accepted' : 'Required to continue'}</p>
              </div>
              {termsAccepted && (
                <button className="modal-close-inline" onClick={() => setShowTerms(false)} aria-label="Close">
                  <X size={20} />
                </button>
              )}
            </div>

            <div className="modal-body">
              <div className="terms-content">
                <div className="terms-intro">
                  ALLOYERS must read and accept this agreement before continuing.
                </div>
                {termsContent.map((section) => (
                  <div key={section.title} className="terms-section">
                    <div className="terms-title">{section.title}</div>
                    <ul className="terms-list">
                      {section.items.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>

              {!termsAccepted && (
                <div className="terms-footer">
                  <label className="terms-check">
                    <input
                      type="checkbox"
                      checked={termsChecked}
                      onChange={(e) => setTermsChecked(e.target.checked)}
                    />
                    <span>I have read and accept the ALLOY MAP agreement.</span>
                  </label>
                  <div className="terms-actions">
                    <button className="admin-btn" onClick={handleLogout}>Log out</button>
                    <button
                      className="download-btn"
                      disabled={!termsChecked}
                      onClick={handleAcceptTerms}
                    >
                      <CheckCircle2 size={20} />
                      Accept Agreement
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
