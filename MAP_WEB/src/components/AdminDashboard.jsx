import { useState, useEffect, useMemo } from 'react';
import { db } from '../firebase';
import { setDoc, doc, deleteDoc, Timestamp } from 'firebase/firestore';
import {
    X, Plus, Trash2, Edit2, Users, Image, Settings,
    MessageSquare, CheckCircle, XCircle, Send, UserCheck,
    Activity, Award, Search, Filter, RefreshCw, Zap,
    Clock, AlertCircle, ChevronDown, ExternalLink, Home,
    Bell, GitBranch, LayoutDashboard, Command, ChevronRight, Menu,
    Terminal, Power, Server, Database, Wifi, WifiOff, LogOut,
    Volume2, Hash, AtSign, Eye, Copy, CheckSquare, Square,
    Lock, Unlock
} from 'lucide-react';
import './AdminDashboard.css';

// Import Firebase services
import {
    sendAnnouncement,
    sendDM,
    sendBulkDM,
    sendStudentNotification,
    giveDestiny,
    addStudent,
    removeStudent,
    approveSubmission,
    unvalidateSubmission,
    rejectSubmission,
    deleteSubmission,
    assignAccounts,
    toggleSystem,
    subscribeToRecentCommands,
    subscribeToCommand
} from '../services/firebaseCommands';

import {
    useStudents,
    useAlloyerStudents,
    useSubmissions,
    useSystemConfig,
    useDiscordChannels,
    useAllowedUsers,
    useBotStatus
} from '../hooks/useFirestoreSync';

const DEFAULT_DESTINY_REWARD = 100;
const BOT_STATUS_TIMEOUT_MS = 10 * 60 * 1000;
const normalizeProjectId = (value) => String(value || '').trim().toUpperCase();
const toMillis = (value) => {
    if (!value) return 0;
    if (typeof value === 'number') return value;
    if (value?.toMillis) return value.toMillis();
    if (value instanceof Date) return value.getTime();
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
};

const getCooldownTotalMinutes = (project = {}) => {
    const totalMinutesRaw = Number(project.cooldownTotalMinutes);
    if (Number.isFinite(totalMinutesRaw) && totalMinutesRaw > 0) {
        return Math.trunc(totalMinutesRaw);
    }
    const legacyDays = Number(project.cooldownDays) || 0;
    return Math.max(0, Math.trunc(legacyDays * 24 * 60));
};

const splitCooldownMinutes = (totalMinutes) => {
    const safeMinutes = Math.max(0, Math.trunc(totalMinutes));
    return {
        days: Math.floor(safeMinutes / (24 * 60)),
        hours: Math.floor((safeMinutes % (24 * 60)) / 60),
        minutes: Math.floor(safeMinutes % 60),
    };
};


const buildProjectFormState = (project = {}) => {
    const reward = Number(project.destinyReward);
    const { days: cooldownDays, hours: cooldownHours, minutes: cooldownMinutes } = splitCooldownMinutes(
        getCooldownTotalMinutes(project)
    );
    return {
        id: project.id || '',
        title: project.title || '',
        subtitle: project.subtitle || '',
        description: project.description || '',
        status: project.status || 'locked',
        order: Number.isFinite(Number(project.order)) ? Number(project.order) : 0,
        connectTo: project.connectTo || '',
        mapX: project.mapX ?? '',
        mapY: project.mapY ?? '',
        imageUrl: project.imageUrl || '',
        downloadUrl: project.downloadUrl || '',
        destinyReward: Number.isFinite(reward) ? reward : DEFAULT_DESTINY_REWARD,
        cooldownDays,
        cooldownHours,
        cooldownMinutes,
    };
};

const SUBMISSION_TEMPLATES = {
    approve: [
        { label: 'Clean & Complete', text: 'Great work — all requirements are met.' },
        { label: 'Polish', text: 'Approved. Solid polish and presentation.' },
        { label: 'On Track', text: 'Approved. Nice progress and clean structure.' }
    ],
    reject: [
        { label: 'Missing Links', text: 'Please include required repo and itch links, then resubmit.' },
        { label: 'Incomplete', text: 'Submission is incomplete. Review the checklist and resubmit.' },
        { label: 'Needs Fixes', text: 'Fix the issues noted in the requirements and resubmit.' }
    ],
    unvalidate: [
        { label: 'Needs Recheck', text: 'Removing validation so this can be reviewed again.' },
        { label: 'Updated Requirements', text: 'Requirements changed — please resubmit for validation.' },
        { label: 'Quality Review', text: 'Validation removed for additional review.' }
    ]
};

const SUBMISSION_ACTIONS = {
    approve: {
        label: 'Approve',
        icon: CheckCircle,
        tone: 'gradient-green',
        buttonClass: 'success-btn',
        templateKey: 'approve',
        placeholder: 'Great work! (optional)',
        requiresFeedback: false
    },
    reject: {
        label: 'Reject',
        icon: XCircle,
        tone: 'gradient-red',
        buttonClass: 'danger-btn',
        templateKey: 'reject',
        placeholder: 'Please explain why this submission was rejected...',
        requiresFeedback: true
    },
    unvalidate: {
        label: 'Remove Validation',
        icon: AlertCircle,
        tone: 'gradient-yellow',
        buttonClass: 'warning-btn',
        templateKey: 'unvalidate',
        placeholder: 'Why is validation being removed? (optional)',
        requiresFeedback: false
    }
};

const getSubmissionActionConfig = (action) => SUBMISSION_ACTIONS[action] || SUBMISSION_ACTIONS.reject;

// Toast notification component
function Toast({ message, type, onClose }) {
    useEffect(() => {
        const timer = setTimeout(onClose, 4000);
        return () => clearTimeout(timer);
    }, [onClose]);

    return (
        <div className={`toast toast-${type}`}>
            {type === 'success' && <CheckCircle size={18} />}
            {type === 'error' && <XCircle size={18} />}
            {type === 'info' && <AlertCircle size={18} />}
            <span>{message}</span>
            <button onClick={onClose}><X size={14} /></button>
        </div>
    );
}

// Searchable dropdown component
function SearchableSelect({
    options,
    value,
    onChange,
    placeholder,
    labelKey = 'label',
    valueKey = 'value',
    icon: Icon,
    emptyMessage = 'No options available'
}) {
    const [isOpen, setIsOpen] = useState(false);
    const [search, setSearch] = useState('');

    const filteredOptions = useMemo(() => {
        if (!search) return options;
        const s = search.toLowerCase();
        return options.filter(opt =>
            (opt[labelKey] || '').toLowerCase().includes(s) ||
            (opt[valueKey] || '').toString().includes(s)
        );
    }, [options, search, labelKey, valueKey]);

    const selectedOption = options.find(opt => opt[valueKey] === value);

    return (
        <div className="searchable-select">
            <div className="select-trigger" onClick={() => setIsOpen(!isOpen)}>
                {Icon && <Icon size={16} />}
                <span className={selectedOption ? '' : 'placeholder'}>
                    {selectedOption ? selectedOption[labelKey] : placeholder}
                </span>
                <ChevronDown size={16} className={isOpen ? 'rotate' : ''} />
            </div>

            {isOpen && (
                <div className="select-dropdown">
                    <div className="select-search">
                        <Search size={14} />
                        <input
                            type="text"
                            placeholder="Search..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            autoFocus
                        />
                    </div>
                    <div className="select-options">
                        {filteredOptions.length === 0 ? (
                            <div className="select-empty">{emptyMessage}</div>
                        ) : (
                            filteredOptions.map((opt) => (
                                <div
                                    key={opt[valueKey]}
                                    className={`select-option ${opt[valueKey] === value ? 'selected' : ''}`}
                                    onClick={() => {
                                        onChange(opt[valueKey]);
                                        setIsOpen(false);
                                        setSearch('');
                                    }}
                                >
                                    <span className="option-label">{opt[labelKey]}</span>
                                    <span className="option-sub">{opt.sub || opt[valueKey]}</span>
                                </div>
                            ))
                        )}
                    </div>
                </div>
            )}

            {isOpen && <div className="select-backdrop" onClick={() => setIsOpen(false)} />}
        </div>
    );
}

function AdminDashboard({ projects, onBack, onRefresh, permissions, isSuperAdmin }) {
    const [activeSection, setActiveSection] = useState('overview');
    const [toast, setToast] = useState(null);
    const [now, setNow] = useState(0);
    const [isNavOpen, setIsNavOpen] = useState(false);

    // Real-time data from Firestore
    const { students, loading: studentsLoading } = useStudents();
    const { students: alloyerStudents } = useAlloyerStudents();
    const { submissions, loading: submissionsLoading } = useSubmissions();
    const { config } = useSystemConfig();
    const { channels, loading: channelsLoading } = useDiscordChannels();
    const { users: allowedUsers } = useAllowedUsers();
    const { status: botStatus } = useBotStatus();

    // Command history
    const [recentCommands, setRecentCommands] = useState([]);

    // Modal states
    const [activeModal, setActiveModal] = useState(null);
    const [modalData, setModalData] = useState({});

    // Filter states
    const [studentSearch, setStudentSearch] = useState('');
    const [submissionFilter, setSubmissionFilter] = useState('all');
    const [projectSearch, setProjectSearch] = useState('');
    const [selectedProjectIds, setSelectedProjectIds] = useState([]);

    // Form states
    const [announcementForm, setAnnouncementForm] = useState({
        channelId: '',
        content: '',
        pingEveryone: false,
        replyToMessageId: ''
    });
    const [dmForm, setDmForm] = useState({ userId: '', content: '' });
    const [destinyForm, setDestinyForm] = useState({ amount: 0, reason: '' });
    const [bulkDmForm, setBulkDmForm] = useState({ userIds: '', content: '' });
    const [addStudentForm, setAddStudentForm] = useState({ userId: '', fullName: '', githubUsername: '', itchUsername: '', email: '', discordName: '' });
    const [notificationForm, setNotificationForm] = useState({ title: '', body: '' });
    const [projectForm, setProjectForm] = useState(() => buildProjectFormState());
    const [submissionFeedback, setSubmissionFeedback] = useState('');
    const [userEmail, setUserEmail] = useState('');
    const [isAdmin, setIsAdmin] = useState(false);
    const [userDiscordName, setUserDiscordName] = useState('');
    const [userFullName, setUserFullName] = useState('');
    const [accountsForm, setAccountsForm] = useState({ github: '', itch: '' });
    const [allowedSearch, setAllowedSearch] = useState('');
    const [permissionsForm, setPermissionsForm] = useState({
        students: false,
        submissions: false,
        announcements: false,
        messaging: false,
        projects: false,
        system: false,
        access: false
    });

    useEffect(() => {
        const startId = setTimeout(() => setNow(Date.now()), 0);
        const id = setInterval(() => setNow(Date.now()), 15000);
        return () => {
            clearTimeout(startId);
            clearInterval(id);
        };
    }, []);

    useEffect(() => {
        if (projects.length === 0) {
            setSelectedProjectIds([]);
            return;
        }
        setSelectedProjectIds((prev) => prev.filter((id) => projects.some((p) => p.id === id)));
    }, [projects]);

    // Subscribe to recent commands
    useEffect(() => {
        const unsubscribe = subscribeToRecentCommands(20, setRecentCommands);
        return () => unsubscribe();
    }, []);

    const alloyerStudentOptions = useMemo(() => {
        return alloyerStudents.map(s => ({
            value: s.discordId || s.id,
            label: s.fullName || 'Unknown',
            sub: `ID: ${s.discordId || s.id}`,
        }));
    }, [alloyerStudents]);

    // Show toast
    const showToast = (message, type = 'info') => {
        setToast({ message, type });
    };

    // Open modal
    const openModal = (type, data = {}) => {
        setActiveModal(type);
        setModalData(data);
    };

    // Close modal
    const closeModal = () => {
        setActiveModal(null);
        setModalData({});
        setSubmissionFeedback('');
    };

    const applySubmissionTemplate = (text) => {
        setSubmissionFeedback((prev) => (prev ? `${prev}\n${text}` : text));
    };

    // Handle project save
    const handleSaveProject = async () => {
        const rawId = String(projectForm.id || '').trim().toUpperCase();
        if (!rawId) {
            showToast('Please enter a project name', 'error');
            return;
        }
        try {
            const isEditing = Boolean(modalData.editing);
            const existing = projects.find(p => String(p.id || '').toUpperCase() === rawId) || null;

            const title = String(projectForm.title || '').trim() || rawId;
            const subtitle = String(projectForm.subtitle || '').trim();
            const description = String(projectForm.description || '').trim();
            const imageUrl = String(projectForm.imageUrl || '').trim();
            const downloadUrl = String(projectForm.downloadUrl || '').trim();
            const rewardSource = projectForm.destinyReward;
            const parsedReward = (rewardSource === '' || rewardSource === null || rewardSource === undefined)
                ? Number.NaN
                : Number(rewardSource);
            const destinyReward = Number.isFinite(parsedReward)
                ? Math.max(0, Math.trunc(parsedReward))
                : DEFAULT_DESTINY_REWARD;
            const cooldownDays = Math.max(0, Math.trunc(Number(projectForm.cooldownDays) || 0));
            const cooldownHours = Math.max(0, Math.trunc(Number(projectForm.cooldownHours) || 0));
            const cooldownMinutes = Math.max(0, Math.trunc(Number(projectForm.cooldownMinutes) || 0));
            const totalCooldownMinutes = cooldownDays * 24 * 60 + cooldownHours * 60 + cooldownMinutes;
            const existingTotalMinutes = isEditing && existing ? getCooldownTotalMinutes(existing) : 0;
            const shouldResetCooldown = isEditing
                && existing
                && existingTotalMinutes !== totalCooldownMinutes;

            const maxOrder = projects.reduce((m, p) => Math.max(m, Number(p.order) || 0), 0);
            const order = isEditing ? (Number(existing?.order) || 0) : (maxOrder + 1);

            const sorted = projects
                .slice()
                .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
            const lastProjectId = sorted.length > 0 ? String(sorted[sorted.length - 1].id || '').toUpperCase() : '';
            const connectTo = isEditing ? (String(existing?.connectTo || '').trim().toUpperCase() || '') : (lastProjectId || '');
            const parent = connectTo ? projects.find(p => String(p.id || '').toUpperCase() === connectTo) : null;

            let mapX = projectForm.mapX === '' ? null : Number(projectForm.mapX);
            let mapY = projectForm.mapY === '' ? null : Number(projectForm.mapY);
            if ((mapX === null || Number.isNaN(mapX) || mapY === null || Number.isNaN(mapY)) && parent && Number.isFinite(Number(parent.mapX)) && Number.isFinite(Number(parent.mapY))) {
                const used = new Set(projects.map(p => `${Number(p.mapX)}:${Number(p.mapY)}`));
                let x = Number(parent.mapX) + 1;
                let y = Number(parent.mapY);
                while (used.has(`${x}:${y}`)) {
                    y += 1;
                }
                mapX = x;
                mapY = y;
            }

            const payload = {
                id: rawId,
                title,
                subtitle,
                description,
                status: isEditing ? (existing?.status || 'locked') : 'locked',
                order,
                connectTo: connectTo || null,
                mapX: Number.isFinite(mapX) ? mapX : null,
                mapY: Number.isFinite(mapY) ? mapY : null,
                imageUrl: imageUrl || null,
                downloadUrl: downloadUrl || null,
                destinyReward,
                cooldownTotalMinutes: totalCooldownMinutes,
                cooldownDays: totalCooldownMinutes / (24 * 60),
            };

            if (totalCooldownMinutes <= 0) {
                payload.cooldownStartAt = null;
            }
            if (shouldResetCooldown) {
                payload.cooldownStartAt = totalCooldownMinutes > 0 ? Timestamp.now() : null;
            }

            await setDoc(doc(db, 'projects', rawId), payload, { merge: true });
            showToast('Project saved successfully!', 'success');
            closeModal();
            setProjectForm(buildProjectFormState());
            onRefresh();
        } catch (error) {
            showToast('Failed to save project: ' + error.message, 'error');
        }
    };

    const normalizeProjectOrder = async (remainingProjects) => {
        const sorted = remainingProjects
            .slice()
            .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
        const updates = sorted
            .map((project, index) => {
                const currentOrder = Number(project.order) || 0;
                if (currentOrder === index) return null;
                return setDoc(doc(db, 'projects', project.id), { order: index }, { merge: true });
            })
            .filter(Boolean);

        if (updates.length > 0) {
            await Promise.all(updates);
        }
    };

    const toggleProjectSelection = (projectId) => {
        setSelectedProjectIds((prev) => {
            if (prev.includes(projectId)) {
                return prev.filter((id) => id !== projectId);
            }
            return [...prev, projectId];
        });
    };

    const toggleSelectAllProjects = () => {
        if (filteredProjects.length === 0) return;
        setSelectedProjectIds((prev) => {
            const visibleIds = filteredProjects.map((project) => project.id);
            const allSelected = visibleIds.every((id) => prev.includes(id));
            if (allSelected) {
                return prev.filter((id) => !visibleIds.includes(id));
            }
            const next = new Set(prev);
            visibleIds.forEach((id) => next.add(id));
            return Array.from(next);
        });
    };

    const handleDeleteProject = async (projectId) => {
        if (!window.confirm('Are you sure you want to delete this project?')) return;
        try {
            await deleteDoc(doc(db, 'projects', projectId));
            await normalizeProjectOrder(projects.filter((p) => p.id !== projectId));
            setSelectedProjectIds((prev) => prev.filter((id) => id !== projectId));
            showToast('Project deleted!', 'success');
            onRefresh();
        } catch (error) {
            showToast('Failed to delete project: ' + error.message, 'error');
        }
    };

    const handleDeleteSelectedProjects = async () => {
        if (selectedProjectIds.length === 0) return;
        const count = selectedProjectIds.length;
        if (!window.confirm(`Delete ${count} selected project${count === 1 ? '' : 's'}?`)) return;
        try {
            await Promise.all(selectedProjectIds.map((projectId) => deleteDoc(doc(db, 'projects', projectId))));
            await normalizeProjectOrder(projects.filter((p) => !selectedProjectIds.includes(p.id)));
            setSelectedProjectIds([]);
            showToast(`${count} project${count === 1 ? '' : 's'} deleted!`, 'success');
            onRefresh();
        } catch (error) {
            showToast('Failed to delete selected projects: ' + error.message, 'error');
        }
    };

    const handleToggleProjectStatus = async (project) => {
        const currentStatus = String(project?.status || 'locked').toLowerCase();
        const nextStatus = currentStatus === 'available' ? 'locked' : 'available';
        try {
            await setDoc(doc(db, 'projects', project.id), { status: nextStatus }, { merge: true });
            showToast(`Project ${project.id} ${nextStatus === 'available' ? 'unlocked' : 'locked'}!`, 'success');
            onRefresh();
        } catch (error) {
            showToast('Failed to update project status: ' + error.message, 'error');
        }
    };

    // Handle announcement
    const handleSendAnnouncement = async () => {
        const channelId = announcementForm.channelId.trim();
        const content = announcementForm.content.trim();
        if (!channelId) {
            showToast('Please select a channel or enter a channel ID', 'error');
            return;
        }
        if (!content) {
            showToast('Please enter announcement content', 'error');
            return;
        }
        try {
            const commandId = await sendAnnouncement(
                channelId,
                content,
                announcementForm.pingEveryone,
                announcementForm.replyToMessageId
            );
            closeModal();
            setAnnouncementForm({ channelId: '', content: '', pingEveryone: false, replyToMessageId: '' });

            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            showToast('Bot executed the command successfully.', 'success');
        } catch (error) {
            showToast('Failed to send: ' + error.message, 'error');
        }
    };

    // Handle DM
    const handleSendDM = async () => {
        if (!dmForm.userId || !dmForm.content) {
            showToast('Please select a user and enter a message', 'error');
            return;
        }
        try {
            const commandId = await sendDM(dmForm.userId, dmForm.content);
            closeModal();
            setDmForm({ userId: '', content: '' });

            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            showToast('Bot executed the command successfully.', 'success');
        } catch (error) {
            showToast('Failed to send: ' + error.message, 'error');
        }
    };

    // Handle destiny
    const handleGiveDestiny = async () => {
        if (!modalData.userId || !destinyForm.amount) {
            showToast('Please enter an amount', 'error');
            return;
        }
        try {
            const commandId = await giveDestiny(modalData.userId, destinyForm.amount, destinyForm.reason);
            closeModal();
            setDestinyForm({ amount: 0, reason: '' });

            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            showToast(`${destinyForm.amount > 0 ? 'Awarded' : 'Deducted'} ${Math.abs(destinyForm.amount)} destiny!`, 'success');
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    const handleSendBulkDM = async () => {
        const raw = (bulkDmForm.userIds || '').trim();
        const content = (bulkDmForm.content || '').trim();
        if (!raw || !content) {
            showToast('Please enter user IDs and a message', 'error');
            return;
        }

        const userIds = raw
            .split(/[\s,]+/g)
            .map((s) => s.trim())
            .filter(Boolean);

        const invalid = userIds.find((id) => !/^\d+$/.test(id));
        if (invalid) {
            showToast('Invalid Discord User ID: ' + invalid, 'error');
            return;
        }

        try {
            const commandId = await sendBulkDM(userIds, content);
            closeModal();
            setBulkDmForm({ userIds: '', content: '' });

            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            showToast('Bulk DM executed successfully.', 'success');
        } catch (error) {
            showToast('Failed to send: ' + error.message, 'error');
        }
    };

    const handlePostNotification = async () => {
        const title = (notificationForm.title || '').trim();
        const body = (notificationForm.body || '').trim();
        if (!title || !body) {
            showToast('Please enter title and message', 'error');
            return;
        }
        try {
            const commandId = await sendStudentNotification(title, body);
            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            showToast('Notification published to students.', 'success');
            closeModal();
            setNotificationForm({ title: '', body: '' });
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    const handleSavePermissions = async () => {
        const email = String(modalData.email || '').trim();
        if (!email) {
            showToast('Missing email', 'error');
            return;
        }
        try {
            await setDoc(doc(db, 'allowedUsers', email), { permissions: permissionsForm }, { merge: true });
            showToast('Permissions updated', 'success');
            closeModal();
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    const handleAddStudent = async () => {
        if (!addStudentForm.userId || !addStudentForm.fullName || !addStudentForm.githubUsername || !addStudentForm.itchUsername) {
            showToast('Please fill Discord ID, full name, GitHub, and Itch', 'error');
            return;
        }
        const cleanEmail = String(addStudentForm.email || '').trim().toLowerCase();
        const cleanDiscordName = String(addStudentForm.discordName || addStudentForm.fullName || '').trim();
        const cleanDiscordId = String(addStudentForm.userId || '').trim();
        try {
            const commandId = await addStudent(
                addStudentForm.userId,
                addStudentForm.fullName,
                addStudentForm.githubUsername,
                addStudentForm.itchUsername
            );
            closeModal();
            setAddStudentForm({ userId: '', fullName: '', githubUsername: '', itchUsername: '', email: '', discordName: '' });

            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            if (cleanEmail && isSuperAdmin) {
                await setDoc(doc(db, 'allowedUsers', cleanEmail), {
                    email: cleanEmail,
                    fullName: String(addStudentForm.fullName || '').trim(),
                    discordName: cleanDiscordName,
                    discordId: cleanDiscordId,
                    isAdmin: false,
                    addedAt: new Date().toISOString()
                }, { merge: true });
            }
            showToast('Student added/updated successfully.', 'success');
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    const handleRemoveStudent = async (student) => {
        const targetId = String(student?.discordId || student?.id || '').trim();
        if (!targetId) {
            showToast('Missing Discord ID for student', 'error');
            return;
        }
        if (!window.confirm(`Remove student ${targetId}? This will delete their record and access entry.`)) return;
        try {
            const commandId = await removeStudent(targetId);
            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            if (isSuperAdmin) {
                const targetEmail = String(student?.email || '').trim().toLowerCase();
                const matches = allowedUsers.filter((u) => {
                    const matchesDiscord = String(u.discordId || '').trim() === targetId;
                    const matchesEmail = targetEmail && String(u.id || u.email || '').trim().toLowerCase() === targetEmail;
                    return matchesDiscord || matchesEmail;
                });
                if (matches.length > 0) {
                    await Promise.all(matches.map((u) => deleteDoc(doc(db, 'allowedUsers', u.id))));
                }
            }
            showToast('Student removed successfully.', 'success');
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    const getAccessUserForStudent = (student) => {
        const discordId = String(student.discordId || student.id || '').trim();
        if (!discordId) return null;
        return allowedUsers.find((u) => String(u.discordId || '').trim() === discordId) || null;
    };

    const openAccessForStudent = (student) => {
        if (!allowed.access) {
            showToast('No access to Access Management', 'error');
            return;
        }
        const searchValue = String(student.email || student.discordId || student.id || student.fullName || '').trim();
        setAllowedSearch(searchValue);
        setActiveSection('users');
    };

    // Handle assign accounts
    const handleAssignAccounts = async () => {
        try {
            const commandId = await assignAccounts(modalData.userId, accountsForm.github, accountsForm.itch);
            closeModal();
            setAccountsForm({ github: '', itch: '' });

            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            showToast('Accounts updated!', 'success');
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    // Handle submission approve/reject
    const handleSubmissionAction = async (action) => {
        if (action === 'reject' && !submissionFeedback) {
            showToast('Please provide feedback for rejection', 'error');
            return;
        }
        if (action === 'unvalidate') {
            const ok = window.confirm('Remove validation for this submission?');
            if (!ok) return;
        }
        try {
            let commandId = null;
            if (action === 'approve') {
                commandId = await approveSubmission(modalData.id, submissionFeedback);
            } else if (action === 'unvalidate') {
                commandId = await unvalidateSubmission(modalData.id, submissionFeedback);
            } else {
                commandId = await rejectSubmission(modalData.id, submissionFeedback);
            }
            closeModal();

            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            if (action === 'approve') {
                showToast('Submission approved!', 'success');
            } else if (action === 'unvalidate') {
                showToast('Validation removed.', 'success');
            } else {
                showToast('Submission rejected!', 'success');
            }
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    const handleDeleteSubmission = async (sub) => {
        const projectLabel = sub?.projectId ? ` ${sub.projectId}` : '';
        const ok = window.confirm(`Delete this submission${projectLabel}? This removes it from the database.`);
        if (!ok) return;
        try {
            const commandId = await deleteSubmission(sub.id);
            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            showToast('Submission deleted!', 'success');
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    // Handle add/edit user
    const handleAddUser = async () => {
        if (!userEmail) {
            showToast('Please enter an email', 'error');
            return;
        }
        try {
            const email = String(userEmail || '').trim().toLowerCase();
            const isEditing = Boolean(modalData.editing);
            const payload = {
                email,
                isAdmin: isAdmin,
                fullName: String(userFullName || '').trim(),
                discordName: String(userDiscordName || '').trim()
            };
            if (!isEditing) {
                payload.addedAt = new Date().toISOString();
            }
            await setDoc(doc(db, 'allowedUsers', email), payload, { merge: true });
            showToast(isEditing ? `User ${email} updated!` : `User ${email} added!`, 'success');
            setUserEmail('');
            setIsAdmin(false);
            setUserDiscordName('');
            setUserFullName('');
            closeModal();
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    // Toggle system
    const handleToggleSystem = async () => {
        try {
            const commandId = await toggleSystem(!config.studentCommandsEnabled);

            showToast('Command queued. Waiting for bot...', 'info');
            await new Promise((resolve, reject) => {
                const timeoutId = setTimeout(() => {
                    reject(new Error('Bot did not respond yet. Command is still queued.'));
                }, 45000);

                const unsubscribe = subscribeToCommand(commandId, (cmd) => {
                    const status = cmd?.status;
                    if (status === 'completed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        resolve(cmd);
                    }
                    if (status === 'failed') {
                        clearTimeout(timeoutId);
                        unsubscribe?.();
                        reject(new Error(cmd?.result?.message || 'Command failed'));
                    }
                });
            });
            showToast(`Student commands ${!config.studentCommandsEnabled ? 'enabled' : 'disabled'}!`, 'success');
        } catch (error) {
            showToast('Failed: ' + error.message, 'error');
        }
    };

    // Filter data
    const filteredStudents = useMemo(() => {
        if (!studentSearch) return students;
        const s = studentSearch.toLowerCase();
        return students.filter(st =>
            (st.fullName || '').toLowerCase().includes(s) ||
            (st.githubUsername || '').toLowerCase().includes(s) ||
            (st.discordId || '').includes(s)
        );
    }, [students, studentSearch]);

    const filteredSubmissions = useMemo(() => {
        return submissions.filter(sub =>
            submissionFilter === 'all' || sub.status === submissionFilter
        );
    }, [submissions, submissionFilter]);

    const filteredProjects = useMemo(() => {
        if (!projectSearch) return projects;
        const s = projectSearch.toLowerCase();
        return projects.filter(p =>
            p.title.toLowerCase().includes(s) ||
            p.id.toLowerCase().includes(s)
        );
    }, [projects, projectSearch]);

    const allFilteredProjectsSelected = useMemo(() => {
        if (filteredProjects.length === 0) return false;
        return filteredProjects.every((project) => selectedProjectIds.includes(project.id));
    }, [filteredProjects, selectedProjectIds]);

    const filteredAllowedUsers = useMemo(() => {
        if (!allowedSearch) return allowedUsers;
        const s = allowedSearch.toLowerCase();
        return allowedUsers.filter(u =>
            String(u.id || u.email || '').toLowerCase().includes(s) ||
            String(u.discordName || '').toLowerCase().includes(s) ||
            String(u.discordId || '').toLowerCase().includes(s) ||
            String(u.fullName || '').toLowerCase().includes(s)
        );
    }, [allowedUsers, allowedSearch]);

    // Stats
    const stats = useMemo(() => ({
        totalStudents: students.length,
        totalDestiny: students.reduce((sum, s) => sum + (s.destinyBalance || 0), 0),
        pendingSubmissions: submissions.filter(s => s.status === 'pending').length,
        approvedSubmissions: submissions.filter(s => s.status === 'approved').length,
        totalProjects: projects.length,
        activeProjects: projects.filter(p => p.status === 'available').length
    }), [students, submissions, projects]);

    const validationTimesByProject = useMemo(() => {
        const map = new Map();
        submissions.forEach((sub) => {
            const phase = String(sub?.phase || '').trim().toLowerCase();
            const status = String(sub?.status || '').trim().toLowerCase();
            const isValidated = [
                'validated',
                'approved',
                'complete',
                'completed',
                'accepted',
                'passed'
            ].includes(phase) || [
                'approved',
                'validated',
                'complete',
                'completed',
                'accepted',
                'passed'
            ].includes(status);
            if (!isValidated) return;
            const projectId = normalizeProjectId(sub?.projectId || sub?.project_id);
            if (!projectId) return;
            const timeMs = Number(sub?._sortTime) || toMillis(sub?.syncedAt) || toMillis(sub?.createdAt) || 0;
            if (!timeMs) return;
            const existing = map.get(projectId);
            if (!existing || timeMs < existing) {
                map.set(projectId, timeMs);
            }
        });
        return map;
    }, [submissions]);

    const allowed = useMemo(() => {
        if (isSuperAdmin) {
            return {
                students: true,
                submissions: true,
                messaging: true,
                announcements: true,
                projects: true,
                system: true,
                access: true
            };
        }
        const p = permissions || {};
        return {
            students: p.students === true,
            submissions: p.submissions === true,
            messaging: p.messaging === true,
            announcements: p.announcements === true,
            projects: p.projects === true,
            system: p.system === true,
            access: p.access === true
        };
    }, [isSuperAdmin, permissions]);

    useEffect(() => {
        if (!allowed.projects) return;
        if (projects.length === 0 || validationTimesByProject.size === 0) return;

        const sorted = projects
            .slice()
            .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
        const updates = [];
        const nowMs = Number(now) || Date.now();

        sorted.forEach((project, index) => {
            if (index === 0) return;
            const prev = sorted[index - 1];
            const prevId = normalizeProjectId(prev?.id);
            const prevValidatedAt = validationTimesByProject.get(prevId) || 0;
            if (!prevValidatedAt) return;

            const currentStatus = String(project?.status || 'locked').trim().toLowerCase();
            if (currentStatus === 'available') return;

            const update = {};
            const cooldownTotalMinutesRaw = Number(project?.cooldownTotalMinutes);
            const legacyDays = Number(project?.cooldownDays) || 0;
            const cooldownTotalMinutes = Number.isFinite(cooldownTotalMinutesRaw)
                ? cooldownTotalMinutesRaw
                : Math.round(legacyDays * 24 * 60);
            const cooldownTotalMs = cooldownTotalMinutes > 0 ? cooldownTotalMinutes * 60 * 1000 : 0;
            const cooldownStartMs = toMillis(project?.cooldownStartAt);

            if (cooldownTotalMs <= 0) {
                update.status = 'available';
            } else {
                const startMs = cooldownStartMs || prevValidatedAt;
                if (!cooldownStartMs) {
                    update.cooldownStartAt = Timestamp.fromMillis(prevValidatedAt);
                }
                const endMs = startMs + cooldownTotalMs;
                if (nowMs >= endMs) {
                    update.status = 'available';
                }
            }

            if (Object.keys(update).length > 0) {
                updates.push(setDoc(doc(db, 'projects', project.id), update, { merge: true }));
            }
        });

        if (updates.length > 0) {
            Promise.all(updates).catch((error) => {
                console.error('Failed to auto-unlock projects:', error);
            });
        }
    }, [allowed.projects, projects, validationTimesByProject, now]);

    const canMessaging = allowed.messaging || allowed.announcements;
    const submissionAction = useMemo(
        () => getSubmissionActionConfig(modalData.action),
        [modalData.action]
    );
    const submissionFeedbackLabel = submissionAction.label === 'Remove Validation'
        ? 'Reason (optional)'
        : (submissionAction.requiresFeedback ? 'Feedback *' : 'Feedback');
    const SubmissionActionIcon = submissionAction.icon;

    const navItems = useMemo(() => ([
        { id: 'overview', label: 'Overview', icon: LayoutDashboard, show: true },
        { id: 'students', label: 'Students', icon: Users, badge: stats.totalStudents, show: allowed.students },
        { id: 'submissions', label: 'Submissions', icon: GitBranch, badge: stats.pendingSubmissions, show: allowed.submissions },
        { id: 'messaging', label: 'Messaging', icon: MessageSquare, show: canMessaging },
        { id: 'projects', label: 'Projects', icon: Image, badge: stats.totalProjects, show: allowed.projects },
        { id: 'system', label: 'System', icon: Terminal, show: allowed.system },
        { id: 'users', label: 'Access', icon: UserCheck, show: allowed.access },
    ]).filter(i => i.show), [stats.totalStudents, stats.pendingSubmissions, stats.totalProjects, allowed, canMessaging]);

    const currentSection = navItems.some(i => i.id === activeSection) ? activeSection : (navItems[0]?.id || 'overview');

    return (
        <div className="admin-container">
            {/* Toast Notifications */}
            {toast && (
                <Toast
                    message={toast.message}
                    type={toast.type}
                    onClose={() => setToast(null)}
                />
            )}

            {/* Sidebar */}
            <aside className={`admin-sidebar ${isNavOpen ? 'is-open' : ''}`}>
                <div className="sidebar-header">
                    <div className="brand-stack">
                        <span className="brand-title">MAP</span>
                        <span className="brand-badge">ADMIN</span>
                    </div>
                </div>

                <nav className="sidebar-nav">
                    {navItems.map(item => (
                        <button
                            key={item.id}
                            className={`nav-item ${currentSection === item.id ? 'active' : ''}`}
                            onClick={() => {
                                setActiveSection(item.id);
                                setIsNavOpen(false);
                            }}
                        >
                            <item.icon size={18} />
                            <span>{item.label}</span>
                            {item.badge > 0 && <span className="nav-badge">{item.badge}</span>}
                        </button>
                    ))}
                </nav>

                <div className="sidebar-footer">
                    <div className="connection-indicator">
                        <Wifi size={14} className="online" />
                        <span>Connected</span>
                    </div>
                    <button className="nav-item logout" onClick={onBack}>
                        <LogOut size={18} />
                        <span>Exit Admin</span>
                    </button>
                </div>
            </aside>

            <div
                className={`nav-backdrop ${isNavOpen ? 'show' : ''}`}
                onClick={() => setIsNavOpen(false)}
                aria-hidden={!isNavOpen}
            />

            {/* Main Content */}
            <main className="admin-main">
                <div className="mobile-toolbar">
                    <button
                        className="icon-btn"
                        onClick={() => setIsNavOpen(true)}
                        aria-label="Open menu"
                        title="Open menu"
                    >
                        <Menu size={16} />
                    </button>
                    <span className="mobile-toolbar-title">Admin Panel</span>
                    <button
                        className="icon-btn danger"
                        onClick={onBack}
                        aria-label="Exit Admin"
                        title="Exit Admin"
                    >
                        <LogOut size={16} />
                    </button>
                </div>
                {/* Overview Section */}
                {currentSection === 'overview' && (
                    <div className="section">
                        <div className="section-header">
                            <h1>Dashboard Overview</h1>
                            <p>Welcome back! Here's what's happening with your platform.</p>
                        </div>

                        <div className="stats-grid">
                            <div className="stat-card gradient-purple">
                                <div className="stat-icon"><Users size={24} /></div>
                                <div className="stat-info">
                                    <span className="stat-value">{stats.totalStudents}</span>
                                    <span className="stat-label">Total Students</span>
                                </div>
                            </div>
                            <div className="stat-card gradient-blue">
                                <div className="stat-icon"><Zap size={24} /></div>
                                <div className="stat-info">
                                    <span className="stat-value">{stats.totalDestiny.toLocaleString()}</span>
                                    <span className="stat-label">Total Destiny Earned</span>
                                </div>
                            </div>
                            <div className="stat-card gradient-orange">
                                <div className="stat-icon"><Clock size={24} /></div>
                                <div className="stat-info">
                                    <span className="stat-value">{stats.pendingSubmissions}</span>
                                    <span className="stat-label">Pending Reviews</span>
                                </div>
                            </div>
                            <div className="stat-card gradient-green">
                                <div className="stat-icon"><CheckCircle size={24} /></div>
                                <div className="stat-info">
                                    <span className="stat-value">{stats.approvedSubmissions}</span>
                                    <span className="stat-label">Approved</span>
                                </div>
                            </div>
                        </div>

                        <div className="overview-grid">
                            {/* Quick Actions */}
                            <div className="panel">
                                <h3><Command size={18} /> Quick Actions</h3>
                                <div className="quick-actions">
                                    <button className="action-btn primary" onClick={() => openModal('announcement')}>
                                        <Bell size={18} />
                                        <span>Send Announcement</span>
                                    </button>
                                    <button className="action-btn secondary" onClick={() => openModal('dm')}>
                                        <MessageSquare size={18} />
                                        <span>Send Direct Message</span>
                                    </button>
                                    <button className="action-btn" onClick={() => openModal('bulk-dm')}>
                                        <Users size={18} />
                                        <span>Send Bulk Message</span>
                                    </button>
                                    <button className="action-btn" onClick={() => setActiveSection('submissions')}>
                                        <Eye size={18} />
                                        <span>Review Submissions ({stats.pendingSubmissions})</span>
                                    </button>
                                </div>
                            </div>

                            {/* Recent Activity */}
                            <div className="panel">
                                <h3><Activity size={18} /> Recent Commands</h3>
                                {recentCommands.length === 0 ? (
                                    <div className="empty-state small">
                                        <p>No commands executed yet</p>
                                    </div>
                                ) : (
                                    <div className="activity-list">
                                        {recentCommands.slice(0, 5).map(cmd => (
                                            <div key={cmd.id} className="activity-item">
                                                <div className={`activity-dot ${cmd.status}`}></div>
                                                <div className="activity-info">
                                                    <span className="activity-type">{cmd.type.replace('_', ' ')}</span>
                                                    <span className="activity-time">
                                                        {cmd.createdAt?.toDate?.()?.toLocaleString() || 'Just now'}
                                                    </span>
                                                </div>
                                                <span className={`status-pill ${cmd.status}`}>{cmd.status}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* Students Section */}
                {currentSection === 'students' && (
                    <div className="section">
                        <div className="section-header">
                            <div>
                                <h1>Student Management</h1>
                                <p>View and manage all registered students</p>
                            </div>
                            <div className="header-actions">
                                <div className="search-input">
                                    <Search size={16} />
                                    <input
                                        type="text"
                                        placeholder="Search students..."
                                        value={studentSearch}
                                        onChange={(e) => setStudentSearch(e.target.value)}
                                    />
                                </div>
                                <button className="primary-btn" onClick={() => openModal('add-student')}>
                                    <Plus size={18} />
                                    Add Student
                                </button>
                            </div>
                        </div>

                        {studentsLoading ? (
                            <div className="loading-state">
                                <div className="spinner"></div>
                                <p>Loading students...</p>
                            </div>
                        ) : students.length === 0 ? (
                            <div className="empty-state">
                                <Users size={48} />
                                <h3>No Students Yet</h3>
                                <p>Add a student manually, or wait for bot sync.</p>
                                <button className="primary-btn" onClick={() => openModal('add-student')}>
                                    <Plus size={18} />
                                    Add Student
                                </button>
                            </div>
                        ) : (
                            <div className="data-table">
                                <table>
                                    <thead>
                                        <tr>
                                            <th>Student</th>
                                            <th>Destiny</th>
                                            <th>GitHub</th>
                                            <th>Itch.io</th>
                                            <th>Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredStudents.map(student => (
                                            <tr key={student.id}>
                                                <td data-label="Student">
                                                    <div className="user-cell">
                                                        <div className="avatar">{(student.fullName || 'U')[0].toUpperCase()}</div>
                                                        <div>
                                                            <span className="name">{student.fullName || 'Unknown'}</span>
                                                            <span className="discord-id">ID: {student.discordId || student.id}</span>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td data-label="Destiny">
                                                    <span className="destiny-badge">
                                                        <Zap size={12} />
                                                        {student.destinyBalance || 0}
                                                    </span>
                                                </td>
                                                <td data-label="GitHub">
                                                    {student.githubUsername ? (
                                                        <a href={`https://github.com/${student.githubUsername}`} target="_blank" rel="noopener noreferrer" className="link-badge">
                                                            <GitBranch size={12} />
                                                            {student.githubUsername}
                                                        </a>
                                                    ) : (
                                                        <span className="not-linked">Not linked</span>
                                                    )}
                                                </td>
                                                <td data-label="Itch.io">
                                                    {student.itchUsername ? (
                                                        <a href={`https://${student.itchUsername}.itch.io`} target="_blank" rel="noopener noreferrer" className="link-badge">
                                                            {student.itchUsername}
                                                        </a>
                                                    ) : (
                                                        <span className="not-linked">Not linked</span>
                                                    )}
                                                </td>
                                                <td data-label="Actions">
                                                    <div className="action-buttons">
                                                        <button
                                                            className="icon-btn primary"
                                                            title="Award Destiny"
                                                            onClick={() => openModal('destiny', {
                                                                userId: student.discordId || student.id,
                                                                name: student.fullName,
                                                                balance: student.destinyBalance || 0
                                                            })}
                                                        >
                                                            <Award size={16} />
                                                        </button>
                                                        <button
                                                            className="icon-btn"
                                                            title="Send DM"
                                                            onClick={() => {
                                                                setDmForm({ userId: student.discordId || student.id, content: '' });
                                                                openModal('dm');
                                                            }}
                                                        >
                                                            <MessageSquare size={16} />
                                                        </button>
                                                        <button
                                                            className="icon-btn"
                                                            title="Edit student"
                                                            onClick={() => {
                                                                const accessUser = getAccessUserForStudent(student);
                                                                setAddStudentForm({
                                                                    userId: student.discordId || student.id,
                                                                    fullName: student.fullName || '',
                                                                    githubUsername: student.githubUsername || '',
                                                                    itchUsername: student.itchUsername || '',
                                                                    email: accessUser?.id || accessUser?.email || '',
                                                                    discordName: accessUser?.discordName || student.fullName || ''
                                                                });
                                                                openModal('add-student', { editing: true });
                                                            }}
                                                        >
                                                            <Edit2 size={16} />
                                                        </button>
                                                        <button
                                                            className="icon-btn"
                                                            title="Open Access Management"
                                                            onClick={() => openAccessForStudent(student)}
                                                        >
                                                            <ExternalLink size={16} />
                                                        </button>
                                                        <button
                                                            className="icon-btn"
                                                            title="Manage Accounts"
                                                            onClick={() => {
                                                                setAccountsForm({
                                                                    github: student.githubUsername || '',
                                                                    itch: student.itchUsername || ''
                                                                });
                                                                openModal('accounts', {
                                                                    userId: student.discordId || student.id,
                                                                    name: student.fullName
                                                                });
                                                            }}
                                                        >
                                                            <UserCheck size={16} />
                                                        </button>
                                                        <button
                                                            className="icon-btn danger"
                                                            title="Remove student"
                                                            onClick={() => handleRemoveStudent(student)}
                                                        >
                                                            <Trash2 size={16} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}

                {/* Submissions Section */}
                {currentSection === 'submissions' && (
                    <div className="section">
                        <div className="section-header">
                            <div>
                                <h1>Submission Reviews</h1>
                                <p>Review and manage student project submissions</p>
                            </div>
                            <div className="header-actions">
                                <div className="filter-tabs">
                                    {['all', 'pending', 'approved', 'rejected'].map(f => (
                                        <button
                                            key={f}
                                            className={submissionFilter === f ? 'active' : ''}
                                            onClick={() => setSubmissionFilter(f)}
                                        >
                                            {f.charAt(0).toUpperCase() + f.slice(1)}
                                            {f === 'pending' && stats.pendingSubmissions > 0 && (
                                                <span className="count">{stats.pendingSubmissions}</span>
                                            )}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {submissionsLoading ? (
                            <div className="loading-state">
                                <div className="spinner"></div>
                                <p>Loading submissions...</p>
                            </div>
                        ) : filteredSubmissions.length === 0 ? (
                            <div className="empty-state">
                                <CheckCircle size={48} />
                                <h3>No Submissions</h3>
                                <p>{submissionFilter === 'all'
                                    ? 'Submissions will appear here once students submit projects.'
                                    : `No ${submissionFilter} submissions found.`}</p>
                            </div>
                        ) : (
                            <div className="submissions-grid">
                                {filteredSubmissions.map((sub) => {
                                    const status = String(sub.status || '').toLowerCase();
                                    const phase = String(sub.phase || '').toLowerCase();
                                    const isValidated = status === 'approved' || phase === 'validated';
                                    return (
                                        <div key={sub.id} className={`submission-card ${sub.status}`}>
                                            <div className="submission-header">
                                                <span className="project-name">{sub.projectId}</span>
                                                <span className={`status-pill ${sub.status}`}>{sub.status}</span>
                                            </div>
                                            <div className="submission-meta">
                                                <span><Users size={12} /> {sub.userId}</span>
                                                <span><Clock size={12} /> {sub.phase?.replace(/_/g, ' ')}</span>
                                            </div>
                                            {(sub.repoUrl || sub.itchUrl) && (
                                                <div className="submission-links">
                                                    {sub.repoUrl && (
                                                        <a href={sub.repoUrl} target="_blank" rel="noopener noreferrer" className="submission-link">
                                                            <GitBranch size={14} />
                                                            View Repository
                                                            <ExternalLink size={12} />
                                                        </a>
                                                    )}
                                                    {sub.itchUrl && (
                                                        <a href={sub.itchUrl} target="_blank" rel="noopener noreferrer" className="submission-link">
                                                            <ExternalLink size={14} />
                                                            View Itch Link
                                                        </a>
                                                    )}
                                                </div>
                                            )}
                                            <div className="submission-actions">
                                                {sub.status === 'pending' && (
                                                    <>
                                                        <button
                                                            className="approve-btn"
                                                            onClick={() => openModal('submission', { ...sub, action: 'approve' })}
                                                        >
                                                            <CheckCircle size={16} />
                                                            Approve
                                                        </button>
                                                        <button
                                                            className="reject-btn"
                                                            onClick={() => openModal('submission', { ...sub, action: 'reject' })}
                                                        >
                                                            <XCircle size={16} />
                                                            Reject
                                                        </button>
                                                    </>
                                                )}
                                                {isValidated && (
                                                    <button
                                                        className="unvalidate-btn"
                                                        onClick={() => openModal('submission', { ...sub, action: 'unvalidate' })}
                                                    >
                                                        <AlertCircle size={16} />
                                                        Remove Validation
                                                    </button>
                                                )}
                                                <button
                                                    className="delete-btn"
                                                    onClick={() => handleDeleteSubmission(sub)}
                                                >
                                                    <Trash2 size={16} />
                                                    Delete
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                )}

                {/* Messaging Section */}
                {currentSection === 'messaging' && (
                    <div className="section">
                        <div className="section-header">
                            <h1>Messaging Center</h1>
                            <p>Send announcements and direct messages to Discord</p>
                        </div>

                        <div className="messaging-layout">
                            <div className="messaging-options">
                                {(allowed.announcements || allowed.messaging) && (
                                    <div className="message-card" onClick={() => openModal('announcement')}>
                                        <div className="card-icon gradient-purple">
                                            <Bell size={24} />
                                        </div>
                                        <div className="card-content">
                                            <h3>Send Announcement</h3>
                                            <p>Broadcast a message to a Discord channel with optional @everyone ping</p>
                                        </div>
                                        <ChevronRight size={20} />
                                    </div>
                                )}

                                {allowed.messaging && (
                                    <div className="message-card" onClick={() => openModal('dm')}>
                                        <div className="card-icon gradient-blue">
                                            <MessageSquare size={24} />
                                        </div>
                                        <div className="card-content">
                                            <h3>Send Direct Message</h3>
                                            <p>Send a private message to a specific student</p>
                                        </div>
                                        <ChevronRight size={20} />
                                    </div>
                                )}

                                {allowed.messaging && (
                                    <div className="message-card" onClick={() => openModal('bulk-dm')}>
                                        <div className="card-icon gradient-orange">
                                            <Users size={24} />
                                        </div>
                                        <div className="card-content">
                                            <h3>Bulk Message</h3>
                                            <p>Send the same message to multiple students at once</p>
                                        </div>
                                        <ChevronRight size={20} />
                                    </div>
                                )}

                                {allowed.messaging && (
                                    <div className="message-card" onClick={() => openModal('notify')}>
                                        <div className="card-icon gradient-green">
                                            <Bell size={24} />
                                        </div>
                                        <div className="card-content">
                                            <h3>Student Notification</h3>
                                            <p>Publish an update that students will see in their app</p>
                                        </div>
                                        <ChevronRight size={20} />
                                    </div>
                                )}
                            </div>

                            <div className="command-history panel">
                                <h3><Activity size={18} /> Command History</h3>
                                {recentCommands.length === 0 ? (
                                    <div className="empty-state small">
                                        <p>No commands sent yet</p>
                                    </div>
                                ) : (
                                    <div className="history-list">
                                        {recentCommands.map(cmd => (
                                            <div key={cmd.id} className="history-item">
                                                <div className={`history-icon ${cmd.status}`}>
                                                    {cmd.type === 'announcement' && <Bell size={14} />}
                                                    {cmd.type === 'dm' && <MessageSquare size={14} />}
                                                    {cmd.type === 'bulk_dm' && <Users size={14} />}
                                                    {!['announcement', 'dm', 'bulk_dm'].includes(cmd.type) && <Command size={14} />}
                                                </div>
                                                <div className="history-info">
                                                    <span className="history-type">{cmd.type.replace(/_/g, ' ')}</span>
                                                    <span className="history-time">
                                                        {cmd.createdAt?.toDate?.()?.toLocaleString() || 'Just now'}
                                                    </span>
                                                </div>
                                                <span className={`status-pill ${cmd.status}`}>{cmd.status}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* Projects Section */}
                {currentSection === 'projects' && (
                    <div className="section">
                        <div className="section-header">
                            <div>
                                <h1>Project Management</h1>
                                <p>Manage available projects and their status</p>
                            </div>
                            <div className="header-actions">
                                <div className="search-input">
                                    <Search size={16} />
                                    <input
                                        type="text"
                                        placeholder="Search projects..."
                                        value={projectSearch}
                                        onChange={(e) => setProjectSearch(e.target.value)}
                                    />
                                </div>
                                <button
                                    className="secondary-btn"
                                    onClick={toggleSelectAllProjects}
                                    disabled={filteredProjects.length === 0}
                                >
                                    {allFilteredProjectsSelected ? 'Clear Selection' : 'Select All'}
                                </button>
                                <button
                                    className="danger-btn"
                                    onClick={handleDeleteSelectedProjects}
                                    disabled={selectedProjectIds.length === 0}
                                >
                                    <Trash2 size={18} />
                                    Delete Selected{selectedProjectIds.length > 0 ? ` (${selectedProjectIds.length})` : ''}
                                </button>
                                <button className="primary-btn" onClick={() => {
                                    setProjectForm(buildProjectFormState());
                                    openModal('project');
                                }}>
                                    <Plus size={18} />
                                    Add Project
                                </button>
                            </div>
                        </div>

                        <div className="projects-grid">
                            {filteredProjects.map(project => {
                                const rewardRaw = Number(project.destinyReward);
                                const rewardValue = Number.isFinite(rewardRaw)
                                    ? Math.max(0, Math.trunc(rewardRaw))
                                    : DEFAULT_DESTINY_REWARD;
                                return (
                                <div
                                    key={project.id}
                                    className={`project-card ${project.status} ${selectedProjectIds.includes(project.id) ? 'selected' : ''}`}
                                >
                                    <div className="project-header">
                                        <span className="project-id">{project.id}</span>
                                        <span className={`status-pill ${project.status}`}>{project.status}</span>
                                    </div>
                                    <h3 className="project-title">{project.title}</h3>
                                    {project.subtitle && <p className="project-subtitle">{project.subtitle}</p>}
                                    {project.description && <p className="project-description">{project.description}</p>}
                                    <div className="project-meta">
                                        <span>Destiny <strong>{rewardValue}</strong></span>
                                    </div>
                                    <div className="project-footer">
                                        <span className="project-order">Order: {project.order}</span>
                                        <div className="project-actions">
                                            <button
                                                className={`icon-btn select ${selectedProjectIds.includes(project.id) ? 'active' : ''}`}
                                                title={selectedProjectIds.includes(project.id) ? 'Deselect for delete' : 'Select for delete'}
                                                onClick={() => toggleProjectSelection(project.id)}
                                            >
                                                {selectedProjectIds.includes(project.id) ? <CheckSquare size={16} /> : <Square size={16} />}
                                            </button>
                                            <button
                                                className={`icon-btn ${project.status === 'available' ? 'danger' : 'primary'}`}
                                                title={project.status === 'available' ? 'Lock project' : 'Unlock project'}
                                                onClick={() => handleToggleProjectStatus(project)}
                                            >
                                                {project.status === 'available' ? <Lock size={16} /> : <Unlock size={16} />}
                                            </button>
                                            <button
                                                className="icon-btn"
                                                title="Edit destiny reward"
                                                onClick={() => {
                                                    setProjectForm(buildProjectFormState(project));
                                                    openModal('project', { editing: true, focus: 'destinyReward' });
                                                }}
                                            >
                                                <Award size={16} />
                                            </button>
                                            <button
                                                className="icon-btn"
                                                onClick={() => {
                                                    setProjectForm(buildProjectFormState(project));
                                                    openModal('project', { editing: true });
                                                }}
                                            >
                                                <Edit2 size={16} />
                                            </button>
                                            <button
                                                className="icon-btn danger"
                                                onClick={() => handleDeleteProject(project.id)}
                                            >
                                                <Trash2 size={16} />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            );
                            })}
                        </div>
                    </div>
                )}

                {/* System Section */}
                {currentSection === 'system' && (
                    <div className="section">
                        <div className="section-header">
                            <h1>System Controls</h1>
                            <p>Manage bot settings and system configuration</p>
                        </div>

                        <div className="system-grid">
                            <div className="system-card">
                                <div className="system-card-header">
                                    <div className="system-icon gradient-green">
                                        <Power size={20} />
                                    </div>
                                    <div>
                                        <h3>Student Commands</h3>
                                        <p>Enable or disable student bot commands</p>
                                    </div>
                                </div>
                                <div className="toggle-switch">
                                    <span className={config.studentCommandsEnabled ? 'active' : ''}>
                                        {config.studentCommandsEnabled ? 'ENABLED' : 'DISABLED'}
                                    </span>
                                    <button
                                        className={`toggle ${config.studentCommandsEnabled ? 'on' : 'off'}`}
                                        onClick={handleToggleSystem}
                                    >
                                        <div className="toggle-thumb"></div>
                                    </button>
                                </div>
                            </div>

                            <div className="system-card">
                                <div className="system-card-header">
                                    <div className="system-icon gradient-blue">
                                        <Database size={20} />
                                    </div>
                                    <div>
                                        <h3>Data Sync</h3>
                                        <p>Bot syncs data every 60 seconds</p>
                                    </div>
                                </div>
                                <div className="sync-status">
                                    <span className="sync-indicator online"></span>
                                    <span>Last sync: Just now</span>
                                </div>
                            </div>

                            <div className="system-card">
                                <div className="system-card-header">
                                    <div className="system-icon gradient-purple">
                                        <Server size={20} />
                                    </div>
                                    <div>
                                        <h3>Firebase Status</h3>
                                        <p>Firestore connection status</p>
                                    </div>
                                </div>
                                {(() => {
                                    const seen = botStatus?.lastSeenAt?.toMillis?.() || 0;
                                    const online = botStatus?.online !== false && seen > 0 && now - seen < BOT_STATUS_TIMEOUT_MS;
                                    return (
                                        <>
                                            <div className={`connection-badge ${online ? 'online' : ''}`}>
                                                {online ? <Wifi size={14} /> : <WifiOff size={14} />}
                                                {online ? 'Bot online' : 'Bot offline'}
                                            </div>
                                            <div className="sync-status">
                                                <span className={`sync-indicator ${online ? 'online' : ''}`}></span>
                                                <span>
                                                    Last seen: {botStatus?.lastSeenAt?.toDate?.()?.toLocaleString?.() || 'Never'}
                                                </span>
                                            </div>
                                        </>
                                    );
                                })()}
                            </div>

                            <div className="system-card full-width">
                                <div className="system-card-header">
                                    <div className="system-icon gradient-orange">
                                        <Activity size={20} />
                                    </div>
                                    <div>
                                        <h3>Platform Statistics</h3>
                                        <p>Real-time platform metrics</p>
                                    </div>
                                </div>
                                <div className="platform-stats">
                                    <div className="platform-stat">
                                        <span className="value">{stats.totalStudents}</span>
                                        <span className="label">Students</span>
                                    </div>
                                    <div className="platform-stat">
                                        <span className="value">{stats.totalDestiny.toLocaleString()}</span>
                                        <span className="label">Total Destiny</span>
                                    </div>
                                    <div className="platform-stat">
                                        <span className="value">{stats.pendingSubmissions}</span>
                                        <span className="label">Pending</span>
                                    </div>
                                    <div className="platform-stat">
                                        <span className="value">{stats.approvedSubmissions}</span>
                                        <span className="label">Approved</span>
                                    </div>
                                    <div className="platform-stat">
                                        <span className="value">{stats.activeProjects}/{stats.totalProjects}</span>
                                        <span className="label">Active Projects</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* Users Section */}
                {currentSection === 'users' && (
                    <div className="section">
                        <div className="section-header">
                            <div>
                                <h1>Access Management</h1>
                                <p>Manage who can access the website</p>
                            </div>
                            <div className="header-actions">
                                <div className="search-input">
                                    <Search size={16} />
                                    <input
                                        type="text"
                                        placeholder="Search emails or Discord..."
                                        value={allowedSearch}
                                        onChange={(e) => setAllowedSearch(e.target.value)}
                                    />
                                </div>
                                <button
                                    className="primary-btn"
                                    onClick={() => {
                                        setUserEmail('');
                                        setIsAdmin(false);
                                        setUserDiscordName('');
                                        setUserFullName('');
                                        openModal('user');
                                    }}
                                >
                                    <Plus size={18} />
                                    Add User
                                </button>
                            </div>
                        </div>

                        <div className="panel">
                            <div className="info-box">
                                <AlertCircle size={20} />
                                <div>
                                    <h4>User Access</h4>
                                    <p>Add student emails to grant them access to the platform. Users marked as admin will have access to this dashboard.</p>
                                </div>
                            </div>
                            {filteredAllowedUsers.length === 0 ? (
                                <div className="empty-state small">
                                    <p>No allowed users found</p>
                                </div>
                            ) : (
                                <div className="data-table">
                                    <table>
                                        <thead>
                                            <tr>
                                                <th>Email</th>
                                                <th>Role</th>
                                                <th>Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredAllowedUsers.map((u) => (
                                                <tr key={u.id}>
                                                    <td data-label="Email">
                                                        <div className="user-cell">
                                                            <div className="avatar">{String(u.id || 'U')[0].toUpperCase()}</div>
                                                            <div>
                                                                <span className="name">{u.id}</span>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td data-label="Role">
                                                        <span className={`status-pill ${u.isAdmin ? 'approved' : 'pending'}`}>
                                                            {u.isAdmin ? 'admin' : 'user'}
                                                        </span>
                                                    </td>
                                                    <td data-label="Actions">
                                                        <div className="action-buttons">
                                                            {isSuperAdmin && (
                                                                <button
                                                                    className="icon-btn"
                                                                    title="Edit user"
                                                                    onClick={() => {
                                                                        setUserEmail(u.id);
                                                                        setIsAdmin(Boolean(u.isAdmin));
                                                                        setUserDiscordName(String(u.discordName || ''));
                                                                        setUserFullName(String(u.fullName || ''));
                                                                        openModal('user', { editing: true });
                                                                    }}
                                                                >
                                                                    <Edit2 size={16} />
                                                                </button>
                                                            )}
                                                            {isSuperAdmin && (
                                                                <button
                                                                    className="icon-btn"
                                                                    title="Edit permissions"
                                                                    onClick={() => {
                                                                        setPermissionsForm({
                                                                            students: u.permissions?.students === true,
                                                                            submissions: u.permissions?.submissions === true,
                                                                            announcements: u.permissions?.announcements === true,
                                                                            messaging: u.permissions?.messaging === true,
                                                                            projects: u.permissions?.projects === true,
                                                                            system: u.permissions?.system === true,
                                                                            access: u.permissions?.access === true
                                                                        });
                                                                        openModal('perms', { email: u.id });
                                                                    }}
                                                                >
                                                                    <Settings size={16} />
                                                                </button>
                                                            )}
                                                            <button
                                                                className="icon-btn"
                                                                title={u.isAdmin ? 'Revoke admin' : 'Make admin'}
                                                                onClick={async () => {
                                                                    try {
                                                                        await setDoc(doc(db, 'allowedUsers', u.id), { isAdmin: !u.isAdmin }, { merge: true });
                                                                        showToast('Updated access', 'success');
                                                                    } catch (error) {
                                                                        showToast('Failed: ' + error.message, 'error');
                                                                    }
                                                                }}
                                                            >
                                                                <UserCheck size={16} />
                                                            </button>
                                                            <button
                                                                className="icon-btn danger"
                                                                title="Remove access"
                                                                onClick={async () => {
                                                                    if (!window.confirm(`Remove access for ${u.id}?`)) return;
                                                                    try {
                                                                        await deleteDoc(doc(db, 'allowedUsers', u.id));
                                                                        showToast('Access removed', 'success');
                                                                    } catch (error) {
                                                                        showToast('Failed: ' + error.message, 'error');
                                                                    }
                                                                }}
                                                            >
                                                                <Trash2 size={16} />
                                                            </button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                            <a
                                href="https://console.firebase.google.com/project/alloy-hub/firestore/data/~2FallowedUsers"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="external-btn"
                            >
                                <Database size={16} />
                                Manage in Firebase Console
                                <ExternalLink size={14} />
                            </a>
                        </div>
                    </div>
                )}
            </main>

            {/* Modals */}
            {activeModal && (
                <div className="modal-overlay" onClick={closeModal}>
                    <div className="modal" onClick={e => e.stopPropagation()}>
                        {/* Announcement Modal */}
                        {activeModal === 'announcement' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-purple"><Bell size={20} /></div>
                                    <div>
                                        <h2>Send Announcement</h2>
                                        <p>Broadcast to a Discord channel</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label>Select Channel</label>
                                        <SearchableSelect
                                            options={channels.map((channel) => ({
                                                value: channel.id,
                                                label: `#${channel.name}`,
                                                sub: channel.guild || channel.id
                                            }))}
                                            value={announcementForm.channelId}
                                            onChange={(value) => setAnnouncementForm(f => ({ ...f, channelId: value }))}
                                            placeholder={channelsLoading ? 'Loading channels...' : 'Choose a channel...'}
                                            icon={Hash}
                                            emptyMessage="No synced channels available"
                                        />
                                        <input
                                            type="text"
                                            value={announcementForm.channelId}
                                            onChange={(e) => setAnnouncementForm(f => ({ ...f, channelId: e.target.value }))}
                                            placeholder="Enter channel ID"
                                            aria-label="Discord channel ID"
                                        />
                                        <small>
                                            {channels.length > 0
                                                ? 'Choose a channel above, or enter any Discord channel ID below'
                                                : 'No synced channels available. Enter a Discord channel ID manually.'}
                                        </small>
                                    </div>
                                    <div className="form-group">
                                        <label>Reply To Message ID (optional)</label>
                                        <input
                                            type="text"
                                            value={announcementForm.replyToMessageId}
                                            onChange={(e) => setAnnouncementForm(f => ({ ...f, replyToMessageId: e.target.value }))}
                                            placeholder="123456789012345678"
                                        />
                                        <small>If set, PIXEL will reply to that message</small>
                                    </div>
                                    <div className="form-group">
                                        <label>Message Content</label>
                                        <textarea
                                            value={announcementForm.content}
                                            onChange={(e) => setAnnouncementForm(f => ({ ...f, content: e.target.value }))}
                                            placeholder="Type your announcement..."
                                            rows={5}
                                        />
                                    </div>
                                    <label className="checkbox-label">
                                        <input
                                            type="checkbox"
                                            checked={announcementForm.pingEveryone}
                                            onChange={(e) => setAnnouncementForm(f => ({ ...f, pingEveryone: e.target.checked }))}
                                        />
                                        <span>Ping @everyone</span>
                                    </label>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handleSendAnnouncement}>
                                        <Send size={16} /> Send Announcement
                                    </button>
                                </div>
                            </>
                        )}

                        {/* DM Modal */}
                        {activeModal === 'dm' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-blue"><MessageSquare size={20} /></div>
                                    <div>
                                        <h2>Send Direct Message</h2>
                                        <p>Message a specific student</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label>ALLOYER (optional)</label>
                                        <SearchableSelect
                                            options={alloyerStudentOptions}
                                            value={dmForm.userId}
                                            onChange={(val) => setDmForm(f => ({ ...f, userId: val }))}
                                            placeholder="Search ALLOYER..."
                                            icon={AtSign}
                                            emptyMessage="No ALLOYERs synced yet"
                                        />
                                        <small>Pick from ALLOYER list or type an ID below</small>
                                    </div>
                                    <div className="form-group">
                                        <label>Discord User ID</label>
                                        <input
                                            type="text"
                                            value={dmForm.userId}
                                            onChange={(e) => setDmForm(f => ({ ...f, userId: e.target.value }))}
                                            placeholder="123456789012345678"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Message</label>
                                        <textarea
                                            value={dmForm.content}
                                            onChange={(e) => setDmForm(f => ({ ...f, content: e.target.value }))}
                                            placeholder="Type your message..."
                                            rows={4}
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handleSendDM}>
                                        <Send size={16} /> Send Message
                                    </button>
                                </div>
                            </>
                        )}

                        {/* Add Student Modal */}
                        {activeModal === 'add-student' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-purple"><Users size={20} /></div>
                                    <div>
                                        <h2>{modalData.editing ? 'Edit Student' : 'Add Student'}</h2>
                                        <p>{modalData.editing ? 'Update student details' : 'Create or update a student record'}</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label>Discord User ID</label>
                                        <input
                                            type="text"
                                            value={addStudentForm.userId}
                                            onChange={(e) => setAddStudentForm(f => ({ ...f, userId: e.target.value }))}
                                            placeholder="390833811203686410"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Full Name</label>
                                        <input
                                            type="text"
                                            value={addStudentForm.fullName}
                                            onChange={(e) => setAddStudentForm(f => ({ ...f, fullName: e.target.value }))}
                                            placeholder="Student Name"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Email (optional)</label>
                                        <input
                                            type="email"
                                            value={addStudentForm.email}
                                            onChange={(e) => setAddStudentForm(f => ({ ...f, email: e.target.value }))}
                                            placeholder="student@example.com"
                                        />
                                        <small>Used to auto-create Access Management entry</small>
                                    </div>
                                    <div className="form-group">
                                        <label>Discord Name (optional)</label>
                                        <input
                                            type="text"
                                            value={addStudentForm.discordName}
                                            onChange={(e) => setAddStudentForm(f => ({ ...f, discordName: e.target.value }))}
                                            placeholder="e.g., mydiscord"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>GitHub Username *</label>
                                        <input
                                            type="text"
                                            value={addStudentForm.githubUsername}
                                            onChange={(e) => setAddStudentForm(f => ({ ...f, githubUsername: e.target.value }))}
                                            placeholder="octocat"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Itch Username *</label>
                                        <input
                                            type="text"
                                            value={addStudentForm.itchUsername}
                                            onChange={(e) => setAddStudentForm(f => ({ ...f, itchUsername: e.target.value }))}
                                            placeholder="itchname"
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handleAddStudent}>
                                        <Plus size={16} /> {modalData.editing ? 'Save Student' : 'Add Student'}
                                    </button>
                                </div>
                            </>
                        )}

                        {/* Bulk DM Modal */}
                        {activeModal === 'bulk-dm' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-orange"><Users size={20} /></div>
                                    <div>
                                        <h2>Bulk Message</h2>
                                        <p>Send the same DM to multiple Discord user IDs</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label>Discord User IDs</label>
                                        <textarea
                                            value={bulkDmForm.userIds}
                                            onChange={(e) => setBulkDmForm(f => ({ ...f, userIds: e.target.value }))}
                                            placeholder="390833811203686410, 123..., 456... (comma or new line separated)"
                                            rows={3}
                                        />
                                        <small>Paste IDs separated by commas, spaces, or new lines</small>
                                    </div>
                                    <div className="form-group">
                                        <label>Message</label>
                                        <textarea
                                            value={bulkDmForm.content}
                                            onChange={(e) => setBulkDmForm(f => ({ ...f, content: e.target.value }))}
                                            placeholder="Type your message..."
                                            rows={4}
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handleSendBulkDM}>
                                        <Send size={16} /> Send Bulk Message
                                    </button>
                                </div>
                            </>
                        )}

                        {activeModal === 'notify' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-green"><Bell size={20} /></div>
                                    <div>
                                        <h2>Student Notification</h2>
                                        <p>Send an update to all students</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label>Title</label>
                                        <input
                                            type="text"
                                            value={notificationForm.title}
                                            onChange={(e) => setNotificationForm(f => ({ ...f, title: e.target.value }))}
                                            placeholder="e.g., New project unlocked"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Message</label>
                                        <textarea
                                            value={notificationForm.body}
                                            onChange={(e) => setNotificationForm(f => ({ ...f, body: e.target.value }))}
                                            placeholder="Write the update students should see..."
                                            rows={4}
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handlePostNotification}>
                                        <Bell size={16} /> Publish
                                    </button>
                                </div>
                            </>
                        )}

                        {activeModal === 'perms' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-purple"><Settings size={20} /></div>
                                    <div>
                                        <h2>User Permissions</h2>
                                        <p>{modalData.email}</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    {[
                                        ['students', 'Students'],
                                        ['submissions', 'Submissions'],
                                        ['announcements', 'Announcements'],
                                        ['messaging', 'Messaging'],
                                        ['projects', 'Projects'],
                                        ['system', 'System'],
                                        ['access', 'Access Management'],
                                    ].map(([key, label]) => (
                                        <label key={key} className="checkbox-label">
                                            <input
                                                type="checkbox"
                                                checked={permissionsForm[key]}
                                                onChange={(e) => setPermissionsForm(f => ({ ...f, [key]: e.target.checked }))}
                                            />
                                            <span>{label}</span>
                                        </label>
                                    ))}
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handleSavePermissions}>
                                        <Settings size={16} /> Save Permissions
                                    </button>
                                </div>
                            </>
                        )}

                        {/* Destiny Modal */}
                        {activeModal === 'destiny' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-yellow"><Award size={20} /></div>
                                    <div>
                                        <h2>Award Destiny</h2>
                                        <p>To: {modalData.name}</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="destiny-balance">
                                        <Zap size={20} />
                                        <span>Current Balance: <strong>{modalData.balance}</strong></span>
                                    </div>
                                    <div className="form-group">
                                        <label>Amount</label>
                                        <input
                                            type="number"
                                            value={destinyForm.amount}
                                            onChange={(e) => setDestinyForm(f => ({ ...f, amount: parseInt(e.target.value) || 0 }))}
                                            placeholder="Enter amount (negative to deduct)"
                                        />
                                        <small>Use positive numbers to award, negative to deduct</small>
                                    </div>
                                    <div className="form-group">
                                        <label>Reason (optional)</label>
                                        <input
                                            type="text"
                                            value={destinyForm.reason}
                                            onChange={(e) => setDestinyForm(f => ({ ...f, reason: e.target.value }))}
                                            placeholder="e.g., Project bonus, Extra credit..."
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handleGiveDestiny}>
                                        <Zap size={16} /> Apply Changes
                                    </button>
                                </div>
                            </>
                        )}

                        {/* Accounts Modal */}
                        {activeModal === 'accounts' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-green"><UserCheck size={20} /></div>
                                    <div>
                                        <h2>Manage Accounts</h2>
                                        <p>For: {modalData.name}</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label>GitHub Username</label>
                                        <input
                                            type="text"
                                            value={accountsForm.github}
                                            onChange={(e) => setAccountsForm(f => ({ ...f, github: e.target.value }))}
                                            placeholder="e.g., octocat"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Itch.io Username</label>
                                        <input
                                            type="text"
                                            value={accountsForm.itch}
                                            onChange={(e) => setAccountsForm(f => ({ ...f, itch: e.target.value }))}
                                            placeholder="e.g., gamedev"
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handleAssignAccounts}>
                                        <UserCheck size={16} /> Save Accounts
                                    </button>
                                </div>
                            </>
                        )}

                        {/* Submission Modal */}
                        {activeModal === 'submission' && (
                            <>
                                <div className="modal-header">
                                    <div className={`modal-icon ${submissionAction.tone}`}>
                                        <SubmissionActionIcon size={20} />
                                    </div>
                                    <div>
                                        <h2>{submissionAction.label} Submission</h2>
                                        <p>{modalData.projectId} by {modalData.userId}</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="template-row">
                                        {(SUBMISSION_TEMPLATES[submissionAction.templateKey] || []).map((template) => (
                                            <button
                                                key={template.label}
                                                type="button"
                                                className="template-chip"
                                                onClick={() => applySubmissionTemplate(template.text)}
                                            >
                                                {template.label}
                                            </button>
                                        ))}
                                    </div>
                                    <div className="form-group">
                                        <label>{submissionFeedbackLabel}</label>
                                        <textarea
                                            value={submissionFeedback}
                                            onChange={(e) => setSubmissionFeedback(e.target.value)}
                                            placeholder={submissionAction.placeholder}
                                            rows={4}
                                        />
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button
                                        className={submissionAction.buttonClass}
                                        onClick={() => handleSubmissionAction(modalData.action)}
                                    >
                                        <SubmissionActionIcon size={16} />
                                        {submissionAction.label}
                                    </button>
                                </div>
                            </>
                        )}

                        {/* Project Modal */}
                        {activeModal === 'project' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-purple"><Image size={20} /></div>
                                    <div>
                                        <h2>{modalData.editing ? 'Edit' : 'Add'} Project</h2>
                                        <p>Configure project details</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label>Project Name</label>
                                        <input
                                            type="text"
                                            value={projectForm.id}
                                            onChange={(e) => setProjectForm(f => ({ ...f, id: e.target.value }))}
                                            placeholder="e.g., MAP05"
                                            disabled={modalData.editing}
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Subtitle</label>
                                        <input
                                            type="text"
                                            value={projectForm.subtitle}
                                            onChange={(e) => setProjectForm(f => ({ ...f, subtitle: e.target.value }))}
                                            placeholder="Short label shown under the title"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Description</label>
                                        <textarea
                                            value={projectForm.description}
                                            onChange={(e) => setProjectForm(f => ({ ...f, description: e.target.value }))}
                                            placeholder="Short description shown to students"
                                            rows={4}
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Destiny Reward</label>
                                        <input
                                            type="number"
                                            min="0"
                                            value={projectForm.destinyReward}
                                            onChange={(e) => setProjectForm(f => ({
                                                ...f,
                                                destinyReward: e.target.value === '' ? '' : Number(e.target.value)
                                            }))}
                                            placeholder="e.g., 100"
                                            autoFocus={modalData.focus === 'destinyReward'}
                                        />
                                        <small>Destiny awarded when a submission is validated</small>
                                    </div>
                                    <div className="form-group">
                                        <label>Cooldown Duration</label>
                                        <div className="form-row-3">
                                            <div>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    step="1"
                                                    value={projectForm.cooldownDays}
                                                    onChange={(e) => setProjectForm(f => ({
                                                        ...f,
                                                        cooldownDays: e.target.value === '' ? '' : Number(e.target.value)
                                                    }))}
                                                    placeholder="Days"
                                                />
                                            </div>
                                            <div>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    step="1"
                                                    value={projectForm.cooldownHours}
                                                    onChange={(e) => setProjectForm(f => ({
                                                        ...f,
                                                        cooldownHours: e.target.value === '' ? '' : Number(e.target.value)
                                                    }))}
                                                    placeholder="Hours"
                                                />
                                            </div>
                                            <div>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    step="1"
                                                    value={projectForm.cooldownMinutes}
                                                    onChange={(e) => setProjectForm(f => ({
                                                        ...f,
                                                        cooldownMinutes: e.target.value === '' ? '' : Number(e.target.value)
                                                    }))}
                                                    placeholder="Minutes"
                                                />
                                            </div>
                                        </div>
                                        <small>Delay before this project unlocks after the previous one is validated</small>
                                    </div>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={() => {
                                        closeModal();
                                        setProjectForm(buildProjectFormState());
                                    }}>Cancel</button>
                                    <button className="primary-btn" onClick={handleSaveProject}>
                                        {modalData.editing ? 'Update' : 'Create'} Project
                                    </button>
                                </div>
                            </>
                        )}

                        {/* User Modal */}
                        {activeModal === 'user' && (
                            <>
                                <div className="modal-header">
                                    <div className="modal-icon gradient-blue"><UserCheck size={20} /></div>
                                    <div>
                                        <h2>{modalData.editing ? 'Edit User' : 'Add User'}</h2>
                                        <p>{modalData.editing ? 'Update access details' : 'Grant website access'}</p>
                                    </div>
                                    <button className="close-btn" onClick={closeModal}><X size={20} /></button>
                                </div>
                                <div className="modal-body">
                                    <div className="form-group">
                                        <label>Full Name (optional)</label>
                                        <input
                                            type="text"
                                            value={userFullName}
                                            onChange={(e) => setUserFullName(e.target.value)}
                                            placeholder="Full Name"
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Email Address*</label>
                                        <input
                                            type="email"
                                            value={userEmail}
                                            onChange={(e) => setUserEmail(e.target.value)}
                                            placeholder="student@example.com"
                                            disabled={modalData.editing}
                                        />
                                    </div>
                                    <div className="form-group">
                                        <label>Discord Name</label>
                                        <input
                                            type="text"
                                            value={userDiscordName}
                                            onChange={(e) => setUserDiscordName(e.target.value)}
                                            placeholder="e.g., mydiscord#1234"
                                        />
                                    </div>
                                    <label className="checkbox-label">
                                        <input
                                            type="checkbox"
                                            checked={isAdmin}
                                            onChange={(e) => setIsAdmin(e.target.checked)}
                                        />
                                        <span>Grant admin access</span>
                                    </label>
                                </div>
                                <div className="modal-footer">
                                    <button className="secondary-btn" onClick={closeModal}>Cancel</button>
                                    <button className="primary-btn" onClick={handleAddUser}>
                                        <UserCheck size={16} /> {modalData.editing ? 'Save User' : 'Add User'}
                                    </button>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

export default AdminDashboard;
