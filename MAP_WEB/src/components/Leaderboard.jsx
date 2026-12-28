import React, { useState, useEffect } from 'react';
import { X, Trophy, Zap, Github, ExternalLink } from 'lucide-react';
import './Leaderboard.css';

const Leaderboard = ({ students, onClose }) => {
  const [sortedStudents, setSortedStudents] = useState([]);
  const [filter, setFilter] = useState('all'); // 'all', 'active', 'inactive'

  useEffect(() => {
    if (!students || students.length === 0) {
      setSortedStudents([]);
      return;
    }

    // Sort students by destinyBalance in descending order
    const sorted = [...students]
      .filter(student => {
        // Filter based on selection
        if (filter === 'active') {
          return student.destinyBalance && student.destinyBalance > 0;
        }
        return true;
      })
      .sort((a, b) => {
        const aBalance = a.destinyBalance || 0;
        const bBalance = b.destinyBalance || 0;
        return bBalance - aBalance;
      });

    setSortedStudents(sorted);
  }, [students, filter]);

  const getTierIcon = (rank) => {
    if (rank === 1) return '🥇';
    if (rank === 2) return '🥈';
    if (rank === 3) return '🥉';
    return null;
  };

  const getTierColor = (rank) => {
    if (rank === 1) return 'tier-gold';
    if (rank === 2) return 'tier-silver';
    if (rank === 3) return 'tier-bronze';
    return '';
  };

  return (
    <div className="leaderboard-overlay">
      <div className="leaderboard-modal">
        <div className="leaderboard-header">
          <div className="leaderboard-title-section">
            <Trophy size={24} className="leaderboard-trophy" />
            <h1>LEADERBOARD</h1>
          </div>
          <button className="close-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div className="leaderboard-filters">
          <button
            className={`filter-btn ${filter === 'all' ? 'active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All Students
          </button>
          <button
            className={`filter-btn ${filter === 'active' ? 'active' : ''}`}
            onClick={() => setFilter('active')}
          >
            Active Only
          </button>
        </div>

        {sortedStudents.length === 0 ? (
          <div className="leaderboard-empty">
            <div className="empty-title">No students found</div>
            <p>Check back later!</p>
          </div>
        ) : (
          <div className="leaderboard-table">
            <div className="leaderboard-header-row">
              <div className="col-rank">RANK</div>
              <div className="col-name">NAME</div>
              <div className="col-points">DESTINY POINTS</div>
              <div className="col-github">GITHUB</div>
              <div className="col-itch">ITCH</div>
            </div>

            <div className="leaderboard-rows">
              {sortedStudents.map((student, index) => {
                const rank = index + 1;
                const tierIcon = getTierIcon(rank);
                const tierColor = getTierColor(rank);

                return (
                  <div
                    key={student.id || student.userId}
                    className={`leaderboard-row ${tierColor}`}
                  >
                    <div className="col-rank">
                      {tierIcon ? (
                        <span className="tier-icon">{tierIcon}</span>
                      ) : (
                        <span className="rank-number">#{rank}</span>
                      )}
                    </div>

                    <div className="col-name">
                      <span className="student-name">{student.fullName || student.userId || '—'}</span>
                      {student.email && (
                        <span className="student-email">{student.email}</span>
                      )}
                    </div>

                    <div className="col-points">
                      <div className="points-value">
                        <Zap size={14} />
                        {student.destinyBalance || 0}
                      </div>
                    </div>

                    <div className="col-github">
                      {student.githubUsername ? (
                        <a
                          href={`https://github.com/${student.githubUsername}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="link-badge github-badge"
                          title={student.githubUsername}
                        >
                          <Github size={14} />
                          {student.githubUsername}
                        </a>
                      ) : (
                        <span className="empty-cell">—</span>
                      )}
                    </div>

                    <div className="col-itch">
                      {student.itchUsername ? (
                        <a
                          href={`https://${student.itchUsername}.itch.io`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="link-badge itch-badge"
                          title={student.itchUsername}
                        >
                          <ExternalLink size={14} />
                          {student.itchUsername}
                        </a>
                      ) : (
                        <span className="empty-cell">—</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="leaderboard-footer">
          <p>Total Students: <strong>{sortedStudents.length}</strong></p>
        </div>
      </div>
    </div>
  );
};

export default Leaderboard;
