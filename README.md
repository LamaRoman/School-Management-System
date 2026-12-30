# Zentara Shikshya (शिक्षा)

A complete digital solution for modern schools — built for Nepali schools (Nursery to Class X).

> A product of Zentara Labs Pvt Ltd

## Tech Stack

- **Database:** PostgreSQL
- **ORM:** Prisma
- **Backend:** Express.js + TypeScript
- **Frontend:** Next.js + TypeScript
- **Mobile:** React Native (Expo)

## Project Structure

```
School-Management-System/
├── backend/          ← Express.js API
│   ├── prisma/       ← Schema, migrations, seed
│   └── src/
│       ├── routes/
│       ├── services/
│       ├── middleware/
│       ├── utils/
│       └── test/
├── frontend/         ← Next.js web app
│   └── src/
│       ├── app/
│       ├── components/
│       ├── hooks/
│       └── lib/
└── mobile-staff/     ← Expo app for teachers and accountants
    └── src/
```

Each of the three sub-projects has its own `package.json` and `package-lock.json`. There is no root-level workspace; install and run each one independently.

## Getting Started

### Prerequisites

- Node.js 18+
- PostgreSQL 14+

### Backend setup

```bash
cd backend
cp .env.example .env       # then edit DATABASE_URL and JWT_SECRET
npm install
npm run migrate            # apply migrations
npm run seed               # seed initial data
npm run dev                # starts API on http://localhost:4000
```

### Frontend setup

```bash
cd frontend
npm install
npm run dev                # starts web app on http://localhost:3000
```

### Staff account email

Set `RESEND_API_KEY` and `RESEND_FROM` in the backend environment before rolling out staff email verification.
Use a sender on a verified Resend domain and set `FRONTEND_URL` to the web app origin used in email links.
New teachers and accountants receive a single-use 48-hour setup link that sets their password and verifies their email.
School admins can resend setup links from Staff Accounts. Staff password-reset links and verification links for existing accounts expire after 10 minutes.
School admin credentials are issued and reset manually by Super Admin.

### Staff mobile app (optional)

```bash
cd mobile-staff
npm install
npx expo start
```

### Default Admin Login

- Email: `admin@school.edu.np`
- Password: `admin123`

## Features

- Credit-hour / grade-point report cards (SEE/NEB-style, A+ to E, GPA weighted by subject credit hours); absent papers print "Ab"
- Weightage-based final results (percentage-first method)
- Absent marks shown as "Ab" instead of 0, both in the app and on printed report cards
- Bikram Sambat date system
- A4/A5 paper size per exam type
- Color and genuinely ink-friendly B&W print support (line-art, no solid fills)
- Conditional practical columns — subjects without a practical component don't show one

## Testing

Backend has Jest + Supertest suites. See `backend/TESTING.md` for setup details.

```bash
cd backend
npm test
```
