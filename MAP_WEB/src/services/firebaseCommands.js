/**
 * Firebase Commands Service
 * Writes commands to Firestore for the Discord bot to execute
 */

import { db } from '../firebase';
import {
    collection,
    addDoc,
    onSnapshot,
    query,
    limit,
    doc,
    getDocs,
    Timestamp
} from 'firebase/firestore';

const COMMANDS_COLLECTION = 'commands';

/**
 * Send a command to the bot via Firestore
 */
export const sendCommand = async (type, payload, createdBy) => {
    try {
        // Use client timestamp as fallback for ordering
        const now = Timestamp.now();

        const docRef = await addDoc(collection(db, COMMANDS_COLLECTION), {
            type,
            payload,
            status: 'pending',
            createdAt: now,
            createdBy: createdBy || 'admin',
            executedAt: null,
            result: null
        });
        console.log('Command sent:', type, docRef.id);
        return docRef.id;
    } catch (error) {
        console.error('Error sending command:', error);
        if (error?.code === 'permission-denied' || String(error?.message || '').includes('Missing or insufficient permissions')) {
            throw new Error('Failed to send command: Firestore rules blocked this write (permission-denied).');
        }
        throw new Error(`Failed to send command: ${error?.message || String(error)}`);
    }
};

/**
 * Send an announcement to a Discord channel
 */
export const sendAnnouncement = async (channelId, content, pingEveryone = false, replyToMessageId = '', createdBy) => {
    if (!channelId) throw new Error('Channel ID is required');
    if (!content) throw new Error('Message content is required');

    const cleanChannelId = String(channelId).trim();
    return sendCommand('announcement', {
        channelId: cleanChannelId,
        content,
        pingEveryone: Boolean(pingEveryone),
        replyToMessageId: String(replyToMessageId || '').trim()
    }, createdBy);
};

/**
 * Send a direct message to a Discord user
 */
export const sendDM = async (userId, content, createdBy) => {
    if (!userId) throw new Error('User ID is required');
    if (!content) throw new Error('Message content is required');

    const cleanUserId = String(userId).trim();
    if (!/^\d+$/.test(cleanUserId)) {
        throw new Error('Invalid Discord User ID. Please use a numeric Discord ID, not a username.');
    }

    return sendCommand('dm', {
        userId: cleanUserId,
        content
    }, createdBy);
};

/**
 * Send bulk DMs to multiple users
 */
export const sendBulkDM = async (userIds, content, createdBy) => {
    if (!userIds || userIds.length === 0) throw new Error('At least one user ID is required');
    if (!content) throw new Error('Message content is required');

    return sendCommand('bulk_dm', {
        userIds: userIds.map(id => String(id).trim()),
        content
    }, createdBy);
};

export const sendStudentNotification = async (title, body, createdBy) => {
    const t = String(title || '').trim();
    const b = String(body || '').trim();
    if (!t || !b) throw new Error('Title and message are required');
    return sendCommand('student_notification', { title: t, body: b }, createdBy);
};

/**
 * Award or deduct destiny points from a student
 */
export const giveDestiny = async (userId, amount, reason, createdBy) => {
    if (!userId) throw new Error('User ID is required');
    if (amount === undefined || amount === null) throw new Error('Amount is required');

    return sendCommand('give_destiny', {
        userId: String(userId).trim(),
        amount: Number(amount),
        reason: reason || 'Admin adjustment'
    }, createdBy);
};

export const addStudent = async (userId, fullName, githubUsername, itchUsername, createdBy) => {
    if (!userId) throw new Error('User ID is required');
    if (!fullName) throw new Error('Full name is required');
    if (!githubUsername) throw new Error('GitHub username is required');
    if (!itchUsername) throw new Error('Itch username is required');

    const cleanUserId = String(userId).trim();
    if (!/^\d+$/.test(cleanUserId)) {
        throw new Error('Invalid Discord User ID. Please use a numeric Discord ID.');
    }

    return sendCommand('add_student', {
        userId: cleanUserId,
        fullName: String(fullName).trim(),
        githubUsername: githubUsername.trim(),
        itchUsername: itchUsername.trim()
    }, createdBy);
};

export const removeStudent = async (userId, createdBy) => {
    if (!userId) throw new Error('User ID is required');
    const cleanUserId = String(userId).trim();
    if (!/^\d+$/.test(cleanUserId)) {
        throw new Error('Invalid Discord User ID. Please use a numeric Discord ID.');
    }

    return sendCommand('remove_student', {
        userId: cleanUserId
    }, createdBy);
};

/**
 * Approve a student submission
 */
export const approveSubmission = async (submissionId, feedback, createdBy) => {
    if (!submissionId) throw new Error('Submission ID is required');

    return sendCommand('approve_submission', {
        submissionId: String(submissionId),
        feedback: feedback || 'Approved'
    }, createdBy);
};

/**
 * Remove validation from a student submission
 */
export const unvalidateSubmission = async (submissionId, reason, createdBy) => {
    if (!submissionId) throw new Error('Submission ID is required');

    return sendCommand('unvalidate_submission', {
        submissionId: String(submissionId),
        reason: String(reason || '').trim()
    }, createdBy);
};

/**
 * Reject a student submission
 */
export const rejectSubmission = async (submissionId, feedback, createdBy) => {
    if (!submissionId) throw new Error('Submission ID is required');
    if (!feedback) throw new Error('Feedback is required for rejection');

    return sendCommand('reject_submission', {
        submissionId: String(submissionId),
        feedback
    }, createdBy);
};

/**
 * Delete a submission
 */
export const deleteSubmission = async (submissionId, createdBy) => {
    if (!submissionId) throw new Error('Submission ID is required');

    return sendCommand('delete_submission', {
        submissionId: String(submissionId)
    }, createdBy);
};

/**
 * Cancel a student submission
 */
export const cancelSubmission = async (submissionId, createdBy) => {
    if (!submissionId) throw new Error('Submission ID is required');

    return sendCommand('cancel_submission', {
        submissionId: String(submissionId)
    }, createdBy);
};

/**
 * Assign GitHub/Itch accounts to a student
 */
export const assignAccounts = async (userId, githubUsername, itchUsername, createdBy) => {
    if (!userId) throw new Error('User ID is required');

    return sendCommand('assign_accounts', {
        userId: String(userId).trim(),
        githubUsername: githubUsername?.trim() || '',
        itchUsername: itchUsername?.trim() || ''
    }, createdBy);
};

/**
 * Toggle student commands on/off
 */
export const toggleSystem = async (enabled, createdBy) => {
    return sendCommand('toggle_system', {
        enabled: Boolean(enabled)
    }, createdBy);
};

/**
 * Subscribe to command status updates
 */
export const subscribeToCommand = (commandId, callback) => {
    return onSnapshot(
        doc(db, COMMANDS_COLLECTION, commandId),
        (snapshot) => {
            if (snapshot.exists()) {
                callback({ id: snapshot.id, ...snapshot.data() });
            }
        },
        (error) => {
            console.error('Error subscribing to command:', error);
        }
    );
};

/**
 * Get recent commands with real-time updates
 * Uses simple query without orderBy to avoid index requirement
 */
export const subscribeToRecentCommands = (limitCount, callback) => {
    // Simple query without orderBy - no index needed
    const q = query(
        collection(db, COMMANDS_COLLECTION),
        limit(limitCount * 2) // Get more to account for client-side sorting
    );

    return onSnapshot(
        q,
        (snapshot) => {
            const commands = [];
            snapshot.forEach((docSnap) => {
                const data = docSnap.data();
                commands.push({
                    id: docSnap.id,
                    ...data,
                    // Ensure createdAt is available for sorting
                    _sortTime: data.createdAt?.toMillis?.() || Date.now()
                });
            });

            // Sort client-side by createdAt descending
            commands.sort((a, b) => b._sortTime - a._sortTime);

            // Limit to requested count
            callback(commands.slice(0, limitCount));
        },
        (error) => {
            console.error('Error subscribing to commands:', error);
            // Return empty array on error
            callback([]);
        }
    );
};

/**
 * Get commands once (not real-time)
 */
export const getRecentCommands = async (limitCount = 20) => {
    try {
        const q = query(
            collection(db, COMMANDS_COLLECTION),
            limit(limitCount * 2)
        );

        const snapshot = await getDocs(q);
        const commands = [];
        snapshot.forEach((docSnap) => {
            const data = docSnap.data();
            commands.push({
                id: docSnap.id,
                ...data,
                _sortTime: data.createdAt?.toMillis?.() || 0
            });
        });

        // Sort client-side
        commands.sort((a, b) => b._sortTime - a._sortTime);
        return commands.slice(0, limitCount);
    } catch (error) {
        console.error('Error getting commands:', error);
        return [];
    }
};
