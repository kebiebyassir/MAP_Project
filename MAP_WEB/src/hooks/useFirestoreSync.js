/**
 * Firestore Sync Hooks
 * Real-time listeners for students, submissions, and system config
 * Uses simple queries without orderBy to avoid index requirements
 */

import { useState, useEffect } from 'react';
import { db } from '../firebase';
import {
    collection,
    onSnapshot,
    query,
    where,
    doc,
    getDoc,
    setDoc,
    limit,
    orderBy
} from 'firebase/firestore';

/**
 * Hook to get real-time students data from Firestore
 * Uses client-side sorting to avoid index requirements
 */
export const useStudents = () => {
    const [students, setStudents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    useEffect(() => {
        // Simple query without orderBy - no index needed
        const q = query(
            collection(db, 'students'),
            limit(500)
        );

        const unsubscribe = onSnapshot(q,
            (snapshot) => {
                const studentsList = [];
                snapshot.forEach((docSnap) => {
                    studentsList.push({ id: docSnap.id, ...docSnap.data() });
                });

                // Sort client-side by destiny balance descending
                studentsList.sort((a, b) => (b.destinyBalance || 0) - (a.destinyBalance || 0));

                setStudents(studentsList);
                setLoading(false);
            },
            (err) => {
                console.error('Error fetching students:', err);
                setError(err);
                setStudents([]);
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, []);

    return { students, loading, error };
};

export const useAlloyerStudents = () => {
    const [students, setStudents] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    useEffect(() => {
        const q = query(
            collection(db, 'students'),
            where('isAlloyer', '==', true),
            limit(1000)
        );

        const unsubscribe = onSnapshot(q,
            (snapshot) => {
                const studentsList = [];
                snapshot.forEach((docSnap) => {
                    studentsList.push({ id: docSnap.id, ...docSnap.data() });
                });

                studentsList.sort((a, b) => String(a.fullName || '').localeCompare(String(b.fullName || '')));

                setStudents(studentsList);
                setLoading(false);
            },
            (err) => {
                console.error('Error fetching ALLOYER students:', err);
                setError(err);
                setStudents([]);
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, []);

    return { students, loading, error };
};

/**
 * Hook to get real-time submissions data from Firestore
 * Uses client-side sorting to avoid index requirements
 */
export const useSubmissions = () => {
    const [submissions, setSubmissions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    useEffect(() => {
        // Order by latest sync so admin sees the most recent states
        const q = query(
            collection(db, 'submissions'),
            orderBy('syncedAt', 'desc'),
            limit(200)
        );

        const unsubscribe = onSnapshot(q,
            (snapshot) => {
                const submissionsList = [];
                snapshot.forEach((docSnap) => {
                    const data = docSnap.data();
                    const createdAt = data?.createdAt ?? data?.created_at ?? data?.submittedAt ?? data?.submitted_at ?? null;
                    const syncedMs = data?.syncedAt?.toMillis?.() || 0;
                    const createdMs = createdAt?.toMillis?.() || Date.parse(createdAt || '') || 0;
                    const userIdStr = String(data?.userIdStr ?? data?.user_id ?? data?.userId ?? '').trim();
                    const projectId = String(data?.projectId ?? data?.project_id ?? '').trim();
                    submissionsList.push({
                        id: docSnap.id,
                        ...data,
                        userIdStr,
                        projectId,
                        repoUrl: data?.repoUrl ?? data?.repo_url,
                        itchUrl: data?.itchUrl ?? data?.itch_url,
                        status: String(data?.status ?? data?.submission_status ?? '').trim(),
                        phase: String(data?.phase ?? data?.submission_phase ?? '').trim(),
                        createdAt,
                        // Ensure we have a sortable timestamp
                        _sortTime: syncedMs || createdMs || Date.now()
                    });
                });

                // Sort client-side by createdAt descending
                submissionsList.sort((a, b) => (b._sortTime || 0) - (a._sortTime || 0));

                setSubmissions(submissionsList);
                setLoading(false);
            },
            (err) => {
                console.error('Error fetching submissions:', err);
                setError(err);
                setSubmissions([]);
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, []);

    return { submissions, loading, error };
};

/**
 * Hook to get real-time system config from Firestore
 */
export const useSystemConfig = () => {
    const [config, setConfig] = useState({
        studentCommandsEnabled: true,
        requiredReviews: 2
    });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    useEffect(() => {
        const docRef = doc(db, 'config', 'system');

        const unsubscribe = onSnapshot(docRef,
            (snapshot) => {
                if (snapshot.exists()) {
                    setConfig(snapshot.data());
                }
                setLoading(false);
            },
            (err) => {
                console.error('Error fetching config:', err);
                setError(err);
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, []);

    const updateConfig = async (updates) => {
        try {
            const docRef = doc(db, 'config', 'system');
            await setDoc(docRef, { ...config, ...updates }, { merge: true });
        } catch (err) {
            console.error('Error updating config:', err);
            throw err;
        }
    };

    return { config, loading, error, updateConfig };
};

/**
 * Hook to get Discord server channels (stored in Firestore by bot)
 */
export const useDiscordChannels = () => {
    const [channels, setChannels] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const docRef = doc(db, 'config', 'discord');

        const unsubscribe = onSnapshot(docRef,
            (snapshot) => {
                if (snapshot.exists()) {
                    const data = snapshot.data();
                    const rawChannels = Array.isArray(data.channels)
                        ? data.channels
                        : Object.values(data.channels || {});
                    const normalizedChannels = rawChannels
                        .map((channel) => {
                            if (typeof channel === 'string' || typeof channel === 'number') {
                                const id = String(channel).trim();
                                return { id, name: id, guild: '' };
                            }

                            const id = String(
                                channel?.id || channel?.channelId || channel?.channel_id || ''
                            ).trim();
                            return {
                                ...channel,
                                id,
                                name: String(
                                    channel?.name || channel?.channelName || channel?.channel_name || id
                                ).trim(),
                                guild: String(
                                    channel?.guild || channel?.guildName || channel?.guild_name || ''
                                ).trim()
                            };
                        })
                        .filter((channel) => channel.id)
                        .filter((channel, index, allChannels) => (
                            allChannels.findIndex((candidate) => candidate.id === channel.id) === index
                        ));
                    setChannels(normalizedChannels);
                } else {
                    setChannels([]);
                }
                setLoading(false);
            },
            (err) => {
                console.error('Error fetching channels:', err);
                setChannels([]);
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, []);

    return { channels, loading };
};

export const useAllowedUsers = () => {
    const [users, setUsers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    useEffect(() => {
        const q = query(
            collection(db, 'allowedUsers'),
            limit(500)
        );

        const unsubscribe = onSnapshot(q,
            (snapshot) => {
                const list = [];
                snapshot.forEach((docSnap) => {
                    list.push({ id: docSnap.id, ...docSnap.data() });
                });
                list.sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));
                setUsers(list);
                setLoading(false);
            },
            (err) => {
                console.error('Error fetching allowed users:', err);
                setError(err);
                setUsers([]);
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, []);

    return { users, loading, error };
};

export const useBotStatus = () => {
    const [status, setStatus] = useState(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const docRef = doc(db, 'config', 'botStatus');

        const unsubscribe = onSnapshot(docRef,
            (snapshot) => {
                if (snapshot.exists()) {
                    setStatus(snapshot.data());
                } else {
                    setStatus(null);
                }
                setLoading(false);
            },
            (err) => {
                console.error('Error fetching bot status:', err);
                setStatus(null);
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, []);

    return { status, loading };
};

/**
 * Get a single student by ID
 */
export const getStudent = async (studentId) => {
    try {
        const docRef = doc(db, 'students', studentId);
        const snapshot = await getDoc(docRef);
        return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
    } catch (err) {
        console.error('Error getting student:', err);
        return null;
    }
};

/**
 * Get a single submission by ID
 */
export const getSubmission = async (submissionId) => {
    try {
        const docRef = doc(db, 'submissions', submissionId);
        const snapshot = await getDoc(docRef);
        return snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null;
    } catch (err) {
        console.error('Error getting submission:', err);
        return null;
    }
};
