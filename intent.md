# Landing page and request CRM

## Purpose

Build a small web app where visitors can learn about a service and request a callback. Give one admin a private workspace to track each request from first contact to completion.

## Public landing page

Use a free introductory consultation as the sample offer. Keep the copy easy to replace. Include a clear headline, a short description, three benefits, and a “Request a callback” button that leads to the form.

Ask for a name and phone number, with an optional message. Show helpful errors next to invalid fields. Confirm submission once the request is saved. If saving fails, keep the visitor’s input so they can try again.

## Admin workspace

Require admin sign-in to view or manage requests. Include a sign-out option.

- List all requests, newest first, showing the submission date, name, phone number, and status.
- Start each request as **New**. Let the admin change it to **In progress** or **Closed**, and reopen it if needed.
- Filter by status or show all requests.
- Open a request to read the visitor’s message and add private, timestamped comments. Keep earlier comments visible.

## Design

Take inspiration from Claude Code’s understated style. Use a warm neutral background, dark text, a muted orange accent, and subtle monospace details. Keep the landing page spacious and the admin list easy to scan. Make both work on phones and desktops.

## Technology and local setup

Use TypeScript, a modern web framework of your choice, Node.js as the application server, and SQLite for storage. Run the app locally as a web service. Leave out deployment, Docker, and infrastructure setup.

Provide short instructions for starting the app, setting up the admin login, and opening both pages in a browser.

## How to check it works

Submit a test request, sign in, find it under **New**, change its status, and add a comment. Restart the service and verify that the request, status, and comment are still there. Sign out and confirm that the admin data is inaccessible.
