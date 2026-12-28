import React, { useState } from 'react';
import { X, Github, Zap, Trophy, Award, Flame, Target, FileText, CheckCircle2, Edit2, Save } from 'lucide-react';
import './StudentProfilePage.css';

const StudentProfilePage = ({
  studentRecord,
  studentDiscordId,
  studentLoading,
  studentError,
  userFullName,
  user,
  latestSubmission,
  latestPhaseLabel,
  latestPhaseTone,
  studentSubmissions,
  achievements,
  PHASE_LABELS,
  PHASE_TONES,
  formatDisplayDate,
  onClose,
  onUpdateStudentInfo,
}) => {
  const [editMode, setEditMode] = useState(false);
  const [editForm, setEditForm] = useState({
    githubUsername: studentRecord?.githubUsername || '',
    itchUsername: studentRecord?.itchUsername || '',
  });
  const [editLoading, setEditLoading] = useState(false);
  const [editError, setEditError] = useState('');

  const handleEditChange = (field, value) => {
    setEditForm(prev => ({
      ...prev,
      [field]: value,
    }));
    setEditError('');
  };

  const handleSaveEdit = async () => {
    if (!editForm.githubUsername.trim() || !editForm.itchUsername.trim()) {
      setEditError('Both fields are required');
      return;
    }

    setEditLoading(true);
    try {
      await onUpdateStudentInfo(editForm.githubUsername, editForm.itchUsername);
      setEditMode(false);
    } catch (error) {
      setEditError(error.message || 'Failed to update profile');
    } finally {
      setEditLoading(false);
    }
  };

  if (!studentDiscordId && !studentLoading) {
    return (
      <div className="profile-page-overlay">
        <div className="profile-page-modal">
          <div className="profile-header-top">
            <h1>Student Profile</h1>
            <button className="close-btn" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
          <div className="profile-empty">
            <div className="empty-title">Account not linked</div>
            <p>Ask an admin to link your Discord ID in Access Management.</p>
          </div>
        </div>
      </div>
    );
  }

  if (studentLoading) {
    return (
      <div className="profile-page-overlay">
        <div className="profile-page-modal">
          <div className="profile-header-top">
            <h1>Student Profile</h1>
            <button className="close-btn" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
          <div className="profile-empty">
            <div className="empty-title">Loading profile...</div>
            <p>Syncing your latest status from PIXEL.</p>
          </div>
        </div>
      </div>
    );
  }

  if (studentError) {
    return (
      <div className="profile-page-overlay">
        <div className="profile-page-modal">
          <div className="profile-header-top">
            <h1>Student Profile</h1>
            <button className="close-btn" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
          <div className="profile-empty">
            <div className="empty-title">Profile unavailable</div>
            <p>{studentError}</p>
          </div>
        </div>
      </div>
    );
  }

  if (!studentRecord) {
    return (
      <div className="profile-page-overlay">
        <div className="profile-page-modal">
          <div className="profile-header-top">
            <h1>Student Profile</h1>
            <button className="close-btn" onClick={onClose}>
              <X size={20} />
            </button>
          </div>
          <div className="profile-empty">
            <div className="empty-title">No student record</div>
            <p>Your Discord ID is linked, but no student profile was found yet.</p>
          </div>
        </div>
      </div>
    );
  }

  // Calculate progress percentage
  const projectsCompleted = Array.isArray(studentRecord?.projectsCompleted)
    ? studentRecord.projectsCompleted.length
    : Number(studentRecord?.projectsCompleted) || 0;
  const destinyBalance = studentRecord?.destinyBalance ?? 0;
  const progressPercentage = Math.min((destinyBalance / 1000) * 100, 100); // Assuming 1000 is max

  return (
    <div className="profile-page-overlay">
      <div className="profile-page-modal">
        {/* Close Button */}
        <button className="close-btn" onClick={onClose}>
          <X size={20} />
        </button>

        {/* Profile Header */}
        <div className="profile-header">
          <div className="profile-name-section">
            <h1 className="profile-title">{studentRecord?.fullName || userFullName || user?.displayName || 'ALLOYER'}</h1>
            <div className="profile-level-badge">ALLOY MEMBER</div>
          </div>
          <div className="profile-meta">
            <span className="meta-item">{studentRecord?.email || 'No email'}</span>
            <span className="meta-divider">•</span>
            <span className="meta-item">Joined since {formatDisplayDate(studentRecord?.joinedDate)?.split(',')[0] || 'Recently'}</span>
          </div>
        </div>

        {/* Progress Section */}
        <div className="progress-section">
          <div className="progress-label">
            <span>Destiny Progress</span>
            <span className="progress-value">{destinyBalance} XP</span>
          </div>
          <div className="progress-bar">
            <div className="progress-fill" style={{ width: `${progressPercentage}%` }}></div>
          </div>
          <div className="progress-sub">
            {projectsCompleted} / 3 projects completed
          </div>
        </div>

        {/* KPI Cards */}
        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-icon">
              <Zap size={18} />
            </div>
            <div className="kpi-content">
              <div className="kpi-value">{destinyBalance}</div>
              <div className="kpi-label">DESTINY BALANCE</div>
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-icon">
              <CheckCircle2 size={18} />
            </div>
            <div className="kpi-content">
              <div className="kpi-value">{projectsCompleted}</div>
              <div className="kpi-label">PROJECTS DONE</div>
            </div>
          </div>

          <div className="kpi-card">
            <div className="kpi-icon">
              <Target size={18} />
            </div>
            <div className="kpi-content">
              <div className="kpi-value">{studentRecord?.currentProject || '—'}</div>
              <div className="kpi-label">CURRENT PROJECT</div>
            </div>
          </div>
        </div>

        {/* Latest Submission */}
        {latestSubmission && (
          <div className="latest-section">
            <h2 className="section-title">Latest Submission</h2>
            <div className="submission-card">
              <div className="submission-header">
                <h3>{latestSubmission?.projectId || 'Project'}</h3>
                <span className={`status-badge tone-${latestPhaseTone}`}>{latestPhaseLabel}</span>
              </div>
              {latestSubmission?.createdAt && (
                <div className="submission-date">{formatDisplayDate(latestSubmission.createdAt)}</div>
              )}
              {latestSubmission?.status && (
                <div className="submission-status">Status: {String(latestSubmission.status || '').toUpperCase()}</div>
              )}
            </div>
          </div>
        )}

        {/* Achievements */}
        {achievements && achievements.length > 0 && (
          <div className="achievements-section">
            <h2 className="section-title">ACHIEVEMENTS</h2>
            <div className="achievements-grid">
              {achievements.map((badge) => {
                const Icon = badge.icon;
                return (
                  <div key={badge.id} className="achievement-item">
                    <div className={`achievement-icon tone-${badge.tone}`}>
                      <Icon size={16} />
                    </div>
                    <div className="achievement-info">
                      <div className="achievement-title">{badge.title}</div>
                      <div className="achievement-desc">{badge.desc}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Account Info */}
        <div className="account-info">
          <div className="account-info-header">
            <h2 className="section-title">ACCOUNT INFO</h2>
            {!editMode && (
              <button className="edit-btn" onClick={() => setEditMode(true)} title="Edit profile">
                <Edit2 size={16} />
                Edit
              </button>
            )}
          </div>

          {!editMode ? (
            <div className="account-grid">
              <div className="account-item">
                <span className="account-label">EMAIL</span>
                <span className="account-value">{studentRecord?.email || '—'}</span>
              </div>
              <div className="account-item">
                <span className="account-label">GITHUB</span>
                <span className="account-value">
                  {studentRecord?.githubUsername ? (
                    <a href={`https://github.com/${studentRecord.githubUsername}`} target="_blank" rel="noopener noreferrer">
                      {studentRecord.githubUsername}
                    </a>
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div className="account-item">
                <span className="account-label">ITCH</span>
                <span className="account-value">
                  {studentRecord?.itchUsername ? (
                    <a href={`https://${studentRecord.itchUsername}.itch.io`} target="_blank" rel="noopener noreferrer">
                      {studentRecord.itchUsername}
                    </a>
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div className="account-item">
                <span className="account-label">ROLE</span>
                <span className="account-value">STUDENT</span>
              </div>
              <div className="account-item">
                <span className="account-label">STATUS</span>
                <span className="account-value green">● ACTIVE</span>
              </div>
              <div className="account-item">
                <span className="account-label">MEMBER SINCE</span>
                <span className="account-value">{formatDisplayDate(studentRecord?.joinedDate)?.split(',')[0] || 'Recently'}</span>
              </div>
            </div>
          ) : (
            <div className="edit-form">
              {editError && <div className="edit-error">{editError}</div>}
              <div className="form-group">
                <label className="form-label">GitHub Username</label>
                <input
                  type="text"
                  className="form-input"
                  value={editForm.githubUsername}
                  onChange={(e) => handleEditChange('githubUsername', e.target.value)}
                  placeholder="Enter your GitHub username"
                />
              </div>
              <div className="form-group">
                <label className="form-label">Itch.io Username</label>
                <input
                  type="text"
                  className="form-input"
                  value={editForm.itchUsername}
                  onChange={(e) => handleEditChange('itchUsername', e.target.value)}
                  placeholder="Enter your Itch.io username"
                />
              </div>
              <div className="form-actions">
                <button
                  className="btn-save"
                  onClick={handleSaveEdit}
                  disabled={editLoading}
                >
                  <Save size={16} />
                  {editLoading ? 'Saving...' : 'Save Changes'}
                </button>
                <button
                  className="btn-cancel"
                  onClick={() => {
                    setEditMode(false);
                    setEditForm({
                      githubUsername: studentRecord?.githubUsername || '',
                      itchUsername: studentRecord?.itchUsername || '',
                    });
                    setEditError('');
                  }}
                  disabled={editLoading}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Recent Submissions */}
        {studentSubmissions && studentSubmissions.length > 0 && (
          <div className="submissions-section">
            <h2 className="section-title">ENROLLED PROJECTS</h2>
            <div className="submissions-list">
              {studentSubmissions.slice(0, 6).map((sub) => {
                const phase = String(sub?.phase || '').trim();
                const label = PHASE_LABELS[phase] || phase || 'In progress';
                const tone = PHASE_TONES[phase] || 'neutral';
                return (
                  <div className="submission-item" key={sub.id}>
                    <div className="submission-item-info">
                      <h3>{sub.projectId || 'Project'}</h3>
                      <p>{formatDisplayDate(sub.createdAt) || 'Recently'}</p>
                    </div>
                    <span className={`status-badge tone-${tone}`}>{label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default StudentProfilePage;
