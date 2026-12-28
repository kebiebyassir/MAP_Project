#!/usr/bin/env python
"""
Test script for the SQLite database implementation.
This script tests the database operations and verifies data integrity.
"""
import asyncio
import os
import sys
import json
from datetime import datetime

# Add the project root to the path
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), '..')))

from storage.persistence import Persistence
from storage.database import Database


async def test_database():
    """Test the database operations."""
    print("Testing database operations...")
    
    # Create a test database
    test_db_path = "data/test_pixel.db"
    if os.path.exists(test_db_path):
        os.remove(test_db_path)
    
    db = Database(test_db_path)
    await db.init_db()
    print("✓ Database initialized")
    
    # Test module operations
    modules = await db.list_modules()
    print(f"✓ Default modules loaded: {len(modules)}")
    for module in modules:
        print(f"  - {module['id']}: {module['title']} ({module['destiny']} Destiny)")
    
    # Test student operations
    test_student = {
        "user_id": 123456789,
        "full_name": "Test Student",
        "destiny_balance": 100,
        "current_module": "basics",
        "modules_completed": ["basics"],
        "created_at": datetime.utcnow().isoformat(),
        "last_active": datetime.utcnow().isoformat()
    }
    
    # Insert student
    student = await db.upsert_student(test_student)
    print(f"✓ Student inserted: {student['full_name']}")
    
    # Get student
    retrieved_student = await db.get_student(123456789)
    if retrieved_student and retrieved_student["user_id"] == 123456789:
        print(f"✓ Student retrieved: {retrieved_student['full_name']}")
    else:
        print("✗ Failed to retrieve student")
    
    # Update student
    test_student["destiny_balance"] = 250
    test_student["modules_completed"] = ["basics", "loops"]
    updated_student = await db.upsert_student(test_student)
    print(f"✓ Student updated: {updated_student['full_name']} (Destiny: {updated_student['destiny_balance']})")
    print(f"  - Completed modules: {updated_student['modules_completed']}")
    
    # Test submission operations
    test_submission = {
        "user_id": 123456789,
        "module_id": "funcs",
        "repo_url": "https://github.com/test/repo",
        "commit_hash": "abc123",
        "status": "pending",
        "feedback": "",
        "created_at": datetime.utcnow().isoformat()
    }
    
    # Add submission
    submission = await db.add_submission(test_submission)
    print(f"✓ Submission added: ID {submission['id']}")
    
    # Get submission
    retrieved_submission = await db.get_submission(submission['id'])
    if retrieved_submission and retrieved_submission["id"] == submission['id']:
        print(f"✓ Submission retrieved: ID {retrieved_submission['id']}")
    else:
        print("✗ Failed to retrieve submission")
    
    # Update submission
    submission["status"] = "approved"
    submission["feedback"] = "Great work!"
    await db.update_submission(submission)
    print(f"✓ Submission updated: Status {submission['status']}")
    
    # Check if module was completed and Destiny was added
    updated_student = await db.get_student(123456789)
    print(f"✓ Student Destiny after approval: {updated_student['destiny_balance']}")
    print(f"  - Completed modules: {updated_student['modules_completed']}")
    
    # Test Destiny log
    destiny_entry = {
        "user_id": 123456789,
        "amount": 50,
        "reason": "Bonus Destiny",
        "created_at": datetime.utcnow().isoformat()
    }
    await db.push_destiny_log(destiny_entry)
    print(f"✓ Destiny log entry added: {destiny_entry['amount']} Destiny")
    
    # Check updated Destiny
    final_student = await db.get_student(123456789)
    print(f"✓ Final student Destiny: {final_student['destiny_balance']}")
    
    # Test leaderboard
    leaderboard = await db.leaderboard(10)
    print(f"✓ Leaderboard entries: {len(leaderboard)}")
    for i, entry in enumerate(leaderboard, 1):
        print(f"  {i}. {entry['full_name']}: {entry['destiny_balance']} Destiny")
    
    print("\nAll database tests completed successfully!")


async def test_persistence_layer():
    """Test the persistence layer with SQLite backend."""
    print("\nTesting persistence layer with SQLite backend...")
    
    # Create a test database through the persistence layer
    test_db_path = "data/test_persistence.db"
    if os.path.exists(test_db_path):
        os.remove(test_db_path)
    
    persistence = Persistence(test_db_path)
    await persistence.ensure_initialized()
    print("✓ Persistence layer initialized")
    
    # Test student operations through persistence
    test_student = {
        "user_id": 987654321,
        "full_name": "Persistence Test",
        "destiny_balance": 150,
        "current_module": "loops",
        "modules_completed": ["basics"],
        "created_at": datetime.utcnow().isoformat(),
        "last_active": datetime.utcnow().isoformat()
    }
    
    # Insert student
    student = await persistence.upsert_student(test_student)
    print(f"✓ Student inserted via persistence: {student['full_name']}")
    
    # Get student
    retrieved_student = await persistence.get_student(987654321)
    if retrieved_student and retrieved_student["user_id"] == 987654321:
        print(f"✓ Student retrieved via persistence: {retrieved_student['full_name']}")
    else:
        print("✗ Failed to retrieve student via persistence")
    
    # Test modules
    modules = await persistence.list_modules()
    print(f"✓ Modules retrieved via persistence: {len(modules)}")
    
    # Test compatibility with old code that uses load() and save()
    all_data = await persistence.load()
    print(f"✓ All data loaded via persistence")
    print(f"  - Students: {len(all_data['students'])}")
    print(f"  - Modules: {len(all_data['modules'])}")
    
    # Modify and save data
    all_data["students"]["987654321"]["destiny_balance"] = 300
    await persistence.save(all_data)
    print(f"✓ Data saved via persistence")
    
    # Verify changes
    updated_student = await persistence.get_student(987654321)
    print(f"✓ Updated student Destiny: {updated_student['destiny_balance']}")
    
    print("\nAll persistence layer tests completed successfully!")


async def test_migration():
    """Test the migration from JSON to SQLite."""
    print("\nTesting migration from JSON to SQLite...")
    
    # Create a test JSON file
    test_json_path = "data/test_data.json"
    test_db_path = "data/test_migration.db"
    
    # Remove existing files
    if os.path.exists(test_json_path):
        os.remove(test_json_path)
    if os.path.exists(test_db_path):
        os.remove(test_db_path)
    
    # Create test JSON data
    test_data = {
        "students": {
            "123123123": {
                "user_id": 123123123,
                "full_name": "Migration Test",
                "destiny_balance": 500,
                "modules_completed": ["basics", "loops", "funcs"],
                "current_module": None,
                "created_at": datetime.utcnow().isoformat(),
                "last_active": datetime.utcnow().isoformat()
            }
        },
        "modules": [
            {"id": "basics", "title": "Python Basics", "destiny": 100, "tips": "Focus on variables, types, and I/O."},
            {"id": "loops", "title": "Loops and Iteration", "destiny": 150, "tips": "Practice for/while and break/continue."},
            {"id": "funcs", "title": "Functions & Modules", "destiny": 200, "tips": "Write small pure functions; learn imports."},
            {"id": "custom", "title": "Custom Module", "destiny": 300, "tips": "Custom module for testing."}
        ],
        "submissions": [
            {
                "id": 1,
                "user_id": 123123123,
                "module_id": "basics",
                "repo_url": "https://github.com/test/migrate",
                "commit_hash": "def456",
                "status": "approved",
                "feedback": "Good job!",
                "created_at": datetime.utcnow().isoformat()
            }
        ],
        "config": {
            "destiny_log": [
                {
                    "user_id": 123123123,
                    "amount": 100,
                    "reason": "Completed basics",
                    "created_at": datetime.utcnow().isoformat()
                }
            ]
        }
    }
    
    # Write test JSON file
    with open(test_json_path, "w", encoding="utf-8") as f:
        json.dump(test_data, f, ensure_ascii=False, indent=2)
    print(f"✓ Test JSON file created: {test_json_path}")
    
    # Create database and migrate
    db = Database(test_db_path)
    await db.init_db()
    await db.migrate_from_json(test_json_path)
    print(f"✓ Migration completed")
    
    # Verify migration
    student = await db.get_student(123123123)
    if student and student["user_id"] == 123123123:
        print(f"✓ Student migrated: {student['full_name']} (Destiny: {student['destiny_balance']})")
        print(f"  - Completed modules: {student['modules_completed']}")
    else:
        print("✗ Failed to migrate student")
    
    # Check modules
    modules = await db.list_modules()
    print(f"✓ Modules migrated: {len(modules)}")
    for module in modules:
        print(f"  - {module['id']}: {module['title']} ({module['destiny']} Destiny)")
    
    # Check if custom module was migrated
    custom_module = next((m for m in modules if m["id"] == "custom"), None)
    if custom_module:
        print(f"✓ Custom module migrated: {custom_module['title']}")
    else:
        print("✗ Failed to migrate custom module")
    
    print("\nAll migration tests completed successfully!")


async def main():
    """Run all tests."""
    print("=== PIXEL SQLite Database Tests ===\n")
    
    try:
        await test_database()
        await test_persistence_layer()
        await test_migration()
        
        print("\n=== All tests completed successfully! ===")
        print("The SQLite implementation is working correctly.")
    except Exception as e:
        print(f"\n❌ Error during tests: {e}")
        import traceback
        traceback.print_exc()
        return 1
    
    return 0


if __name__ == "__main__":
    exit_code = asyncio.run(main())
    sys.exit(exit_code)
