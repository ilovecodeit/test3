# Security Specification - Workout Tracker

This document specifies the data invariants, test payloads, and security requirements for the Today's Workout application.

## 1. Data Invariants

- A workout log must have all required fields: `id`, `workoutId`, `title`, `dateString`, `timestamp`, `durationMinutes`, `target`, `thumbnail`, and `deviceId`.
- Workout log IDs and `workoutId` must be valid strings.
- `durationMinutes` must be a positive integer.
- `timestamp` must be a valid integer.
- No updates to completed workout logs are permitted once created (workout logs are immutable).
- Users can clear (delete) their own logs using their unique `deviceId`.

## 2. The "Dirty Dozen" Payloads

These 12 test payloads represent malicious or malformed attempts to write to `/workout_logs/{logId}`:

1. **Payload 1: Missing Required Field (`durationMinutes`)**
   ```json
   {
     "id": "log-1",
     "workoutId": "full-body-15",
     "title": "전신 칼로리 폭발 15분 루틴",
     "dateString": "2026.05.28",
     "timestamp": 1779921600000,
     "target": "전신",
     "thumbnail": "https://example.com/thumb.jpg",
     "deviceId": "device-123"
   }
   ```
   *Expected: PERMISSION_DENIED (Missing durationMinutes)*

2. **Payload 2: Negative Duration**
   ```json
   {
     "id": "log-1",
     "workoutId": "full-body-15",
     "title": "전신 칼로리 폭발 15분 루틴",
     "dateString": "2026.05.28",
     "timestamp": 1779921600000,
     "durationMinutes": -10,
     "target": "전신",
     "thumbnail": "https://example.com/thumb.jpg",
     "deviceId": "device-123"
   }
   ```
   *Expected: PERMISSION_DENIED (durationMinutes cannot be negative)*

3. **Payload 3: Injection of Shadow/Ghost Fields**
   ```json
   {
     "id": "log-1",
     "workoutId": "full-body-15",
     "title": "전신",
     "dateString": "2026.05.28",
     "timestamp": 1779921600000,
     "durationMinutes": 15,
     "target": "전신",
     "thumbnail": "https://example.com/thumb.jpg",
     "deviceId": "device-123",
     "isAdminWrite": true
   }
   ```
   *Expected: PERMISSION_DENIED (Strict key size match blocks shadow fields)*

4. **Payload 4: Wrong Data Type (timestamp as string)**
   ```json
   {
     "id": "log-1",
     "workoutId": "full-body-15",
     "title": "전신",
     "dateString": "2026.05.28",
     "timestamp": "2026-05-28",
     "durationMinutes": 15,
     "target": "전신",
     "thumbnail": "https://example.com/thumb.jpg",
     "deviceId": "device-123"
   }
   ```
   *Expected: PERMISSION_DENIED (timestamp must be number)*

5. **Payload 5: Malformed Log ID (Junk character injection)**
   ```json
   {
     "id": "log-1<>#?$!",
     "workoutId": "full-body-15",
     "title": "전신",
     "dateString": "2026.05.28",
     "timestamp": 1779921600000,
     "durationMinutes": 15,
     "target": "전신",
     "thumbnail": "https://example.com/thumb.jpg",
     "deviceId": "device-123"
   }
   ```
   *Expected: PERMISSION_DENIED (Id must match strict standard regex)*

6. **Payload 6: Huge Title Input (Denial of Wallet)**
   ```json
   {
     "id": "log-1",
     "workoutId": "full-body-15",
     "title": "A".repeat(5000),
     "dateString": "2026.05.28",
     "timestamp": 1779921600000,
     "durationMinutes": 15,
     "target": "전신",
     "thumbnail": "https://example.com/thumb.jpg",
     "deviceId": "device-123"
   }
   ```
   *Expected: PERMISSION_DENIED (Title exceeds length boundary of 200 characters)*

7. **Payload 7: Attempting Update (Immutability Violation)**
   *Action: Modifying durationMinutes from 15 to 30 on an existing log*
   ```json
   {
     "durationMinutes": 30
   }
   ```
   *Expected: PERMISSION_DENIED (Workout logs are immutable)*

8. **Payload 8: Empty Target Area**
   ```json
   {
     "id": "log-1",
     "workoutId": "full-body-15",
     "title": "루틴",
     "dateString": "2026.05.28",
     "timestamp": 1779921600000,
     "durationMinutes": 15,
     "target": "",
     "thumbnail": "https://example.com/thumb.jpg",
     "deviceId": "device-123"
   }
   ```
   *Expected: PERMISSION_DENIED (Target string cannot be empty)*

9. **Payload 9: Empty Thumbnail URL**
   ```json
   {
     "id": "log-1",
     "workoutId": "full-body-15",
     "title": "루틴",
     "dateString": "2026.05.28",
     "timestamp": 1779921600000,
     "durationMinutes": 15,
     "target": "하체",
     "thumbnail": "",
     "deviceId": "device-123"
   }
   ```
   *Expected: PERMISSION_DENIED (Thumbnail cannot be empty)*

10. **Payload 10: Empty Device ID**
    ```json
    {
      "id": "log-1",
      "workoutId": "full-body-15",
      "title": "루틴",
      "dateString": "2026.05.28",
      "timestamp": 1779921600000,
      "durationMinutes": 15,
      "target": "하체",
      "thumbnail": "https://example.com/thumb.jpg",
      "deviceId": ""
    }
    ```
    *Expected: PERMISSION_DENIED (deviceId cannot be empty)*

11. **Payload 11: Attempting to overwrite database with custom credentials array**
    ```json
    {
      "id": "log-1",
      "workoutId": "full-body-15",
      "title": "루틴",
      "dateString": "2026.05.28",
      "timestamp": 1779921600000,
      "durationMinutes": 15,
      "target": "하체",
      "thumbnail": "https://example.com/thumb.jpg",
      "deviceId": "device-123",
      "roles": ["admin"]
    }
    ```
    *Expected: PERMISSION_DENIED (Custom admin claim injection blocked by key validation)*

12. **Payload 12: Invalid format for dateString**
    ```json
    {
      "id": "log-1",
      "workoutId": "full-body-15",
      "title": "루틴",
      "dateString": "28-05-2026",
      "timestamp": 1779921600000,
      "durationMinutes": 15,
      "target": "하체",
      "thumbnail": "https://example.com/thumb.jpg",
      "deviceId": "device-123"
    }
    ```
    *Expected: PERMISSION_DENIED (Invalid dateString format)*

## 3. Security Rules Outline

We will implement standard, robust, schema-validating security rules inside `firestore.rules` for the `workout_logs` collection.
