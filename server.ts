import express from "express";
import { createServer as createViteServer } from "vite";
import { WebSocketServer, WebSocket } from "ws";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface DispenseLog {
  id: string;
  location: string;
  type: "Cat" | "Dog";
  coins: number;
  grams: number;
  timestamp: string;
}

interface Admin {
  username: string;
  name: string;
  bio: string;
  managingLocation: string;
  role: "admin" | "main";
  status: "pending" | "approved" | "declined";
  password?: string;
}

interface LoginRecord {
  username: string;
  timestamp: string;
}

// In-memory store
let logs: DispenseLog[] = [];
let locations: string[] = ["Alijis", "Granada", "Mansilingan", "Sum-ag"];
let hopperLevels: Record<string, { cat: number; dog: number; lastSeen?: string }> = {
  "Alijis": { cat: 85, dog: 92, lastSeen: new Date().toISOString() },
  "Granada": { cat: 70, dog: 65, lastSeen: new Date().toISOString() },
  "Mansilingan": { cat: 45, dog: 80, lastSeen: new Date().toISOString() },
  "Sum-ag": { cat: 90, dog: 88, lastSeen: new Date().toISOString() }
};
let locationCoords: Record<string, { lat: number; lng: number; address: string }> = {
  "Alijis": { lat: 10.6386, lng: 122.9511, address: "Alijis Road, Bacolod City" },
  "Granada": { lat: 10.6767, lng: 123.0117, address: "Granada-Alangilan Road, Bacolod City" },
  "Mansilingan": { lat: 10.6322, lng: 122.9844, address: "Mansilingan Main Road, Bacolod City" },
  "Sum-ag": { lat: 10.5925, lng: 122.9236, address: "Sum-ag Highway, Bacolod City" }
};
let admins: Admin[] = [
  { username: "admin", name: "Main Admin", bio: "System Administrator", managingLocation: "All", role: "main", password: "admin", status: "approved" }
];
let loginHistory: LoginRecord[] = [];
let qrCode: string = ""; // Base64 or URL
let galleryImages: string[] = [];
let mission: string = "Providing automated feeding solutions for strays and fostering a compassionate community.";
let vision: string = "A world where every stray has access to food and every community is empowered to care.";
let fundStrayMessage: string = "Your contributions help us maintain the feeding stations and purchase high-quality food for our furry friends. Every peso counts!";
let welcomeSubtitle: string = "Monitor and manage your smart feeding stations in real-time.";
let welcomeHeader: string = "Welcome to PawFeeds";
let systemStatus: string = "System Status: Operational";
let viewerDisplayName: string = "Public";
let signupPrompt: string = "New Admin? Sign UP";
let bannerImage: string = "https://picsum.photos/seed/pawfeeds-banner/1200/400";
let logoImage: string = "https://picsum.photos/seed/pawfeeds-logo/200/200";
let loginBackgroundImage: string = "https://picsum.photos/seed/pawfeeds-login/1920/1080";

async function startServer() {
  const app = express();
  const PORT = process.env.PORT || 3000;

  app.use(express.json());

  // API Endpoint for Arduino/GSM
  app.post("/api/dispense", (req, res) => {
    const { location, type, coins, catLevel, dogLevel, lat, lng } = req.body;
    if (!location || !type || typeof coins !== "number") {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const newLog: DispenseLog = {
      id: Math.random().toString(36).substring(7),
      location,
      type,
      coins,
      grams: coins,
      timestamp: new Date().toISOString(),
    };

    // Update hopper levels and coordinates if provided
    let updated = false;
    if (hopperLevels[location]) {
      if (typeof catLevel === "number") hopperLevels[location].cat = catLevel;
      if (typeof dogLevel === "number") hopperLevels[location].dog = dogLevel;
      hopperLevels[location].lastSeen = new Date().toISOString();
      updated = true;
    }

    if (locationCoords[location] && typeof lat === "number" && typeof lng === "number") {
      locationCoords[location].lat = lat;
      locationCoords[location].lng = lng;
      updated = true;
    }

    if (updated) {
      broadcast({ type: "LOCATIONS_UPDATE", data: { locations, hopperLevels, locationCoords } });
    }

    logs.unshift(newLog);
    if (logs.length > 500) logs.pop();
    broadcast({ type: "NEW_DISPENSE", data: newLog });
    res.status(201).json(newLog);
  });

  // Location Management
  app.get("/api/logs", (req, res) => res.json(logs));
  app.get("/api/locations", (req, res) => res.json({ locations, hopperLevels, locationCoords }));
  app.post("/api/locations", (req, res) => {
    const { name } = req.body;
    if (name && !locations.includes(name)) {
      locations.push(name);
      hopperLevels[name] = { cat: 100, dog: 100 };
      locationCoords[name] = { lat: 10.6386, lng: 122.9511, address: "New Station" };
      broadcast({ type: "LOCATIONS_UPDATE", data: { locations, hopperLevels, locationCoords } });
      return res.status(201).json({ locations, hopperLevels, locationCoords });
    }
    res.status(400).json({ error: "Invalid location" });
  });

  app.delete("/api/locations/:name", (req, res) => {
    const { name } = req.params;
    locations = locations.filter(l => l !== name);
    delete hopperLevels[name];
    delete locationCoords[name];
    broadcast({ type: "LOCATIONS_UPDATE", data: { locations, hopperLevels, locationCoords } });
    res.json({ locations, hopperLevels, locationCoords });
  });

  app.put("/api/locations/:name", (req, res) => {
    const { name } = req.params;
    const { newName } = req.body;
    const idx = locations.indexOf(name);
    if (idx !== -1 && newName && !locations.includes(newName)) {
      locations[idx] = newName;
      hopperLevels[newName] = hopperLevels[name];
      delete hopperLevels[name];
      locationCoords[newName] = locationCoords[name];
      delete locationCoords[name];
      // Update logs as well
      logs = logs.map(log => log.location === name ? { ...log, location: newName } : log);
      broadcast({ type: "LOCATIONS_UPDATE", data: { locations, hopperLevels, locationCoords } });
      broadcast({ type: "INIT", data: logs }); // Refresh logs for all clients
      return res.json({ locations, hopperLevels, locationCoords });
    }
    res.status(400).json({ error: "Invalid rename" });
  });

  app.post("/api/locations/refill", (req, res) => {
    const { location, type, level } = req.body;
    if (location && hopperLevels[location] && (type === "cat" || type === "dog") && typeof level === "number") {
      hopperLevels[location][type] = level;
      broadcast({ type: "LOCATIONS_UPDATE", data: { locations, hopperLevels } });
      return res.json({ success: true, hopperLevels });
    }
    res.status(400).json({ error: "Invalid refill request" });
  });

  // Auth & Admin Management
  app.post("/api/login", (req, res) => {
    const { username, password } = req.body;
    const admin = admins.find(a => a.username === username && a.password === password);
    if (admin) {
      if (admin.status !== "approved") {
        return res.status(403).json({ error: "Your account is pending approval by the Main Admin." });
      }
      loginHistory.unshift({ username, timestamp: new Date().toISOString() });
      if (loginHistory.length > 100) loginHistory.pop();
      const { password: _, ...adminData } = admin;
      return res.json(adminData);
    }
    res.status(401).json({ error: "Invalid credentials" });
  });

  app.post("/api/signup", (req, res) => {
    const { username, password, name, managingLocation } = req.body;
    if (admins.find(a => a.username === username)) return res.status(400).json({ error: "Exists" });
    const newAdmin: Admin = { 
      username, 
      password, 
      name, 
      bio: "", 
      managingLocation: managingLocation || "None", 
      role: "admin", 
      status: "pending" 
    };
    admins.push(newAdmin);
    res.status(201).json({ success: true });
  });

  app.get("/api/admin/requests", (req, res) => {
    res.json(admins.filter(a => a.status === "pending"));
  });

  app.put("/api/admin/requests/:username", (req, res) => {
    const { username } = req.params;
    const { status } = req.body; // "approved" or "declined"
    const admin = admins.find(a => a.username === username);
    if (admin) {
      admin.status = status;
      return res.json({ success: true });
    }
    res.status(404).json({ error: "Not found" });
  });

  app.get("/api/history", (req, res) => res.json(loginHistory));
  app.put("/api/profile", (req, res) => {
    const { username, name, bio, managingLocation, password } = req.body;
    const idx = admins.findIndex(a => a.username === username);
    if (idx !== -1) {
      admins[idx] = { ...admins[idx], name, bio, managingLocation };
      if (password) admins[idx].password = password;
      return res.json(admins[idx]);
    }
    res.status(404).json({ error: "Not found" });
  });

  // QR Code & Gallery
  app.get("/api/assets", (req, res) => res.json({ qrCode, galleryImages, mission, vision, fundStrayMessage, welcomeSubtitle, welcomeHeader, systemStatus, viewerDisplayName, bannerImage, logoImage, loginBackgroundImage, signupPrompt }));
  app.post("/api/assets/qr", (req, res) => {
    const { image } = req.body;
    qrCode = image;
    broadcast({ type: "ASSETS_UPDATE", data: { qrCode, galleryImages, mission, vision, fundStrayMessage, welcomeSubtitle, welcomeHeader, systemStatus, viewerDisplayName, bannerImage, logoImage, loginBackgroundImage, signupPrompt } });
    res.json({ success: true });
  });
  app.post("/api/assets/gallery", (req, res) => {
    const { image } = req.body;
    if (image) {
      galleryImages.unshift(image);
      if (galleryImages.length > 20) galleryImages.pop();
      broadcast({ type: "ASSETS_UPDATE", data: { qrCode, galleryImages, mission, vision, fundStrayMessage, welcomeSubtitle, welcomeHeader, systemStatus, viewerDisplayName, bannerImage, logoImage, loginBackgroundImage, signupPrompt } });
      res.status(201).json({ success: true });
    } else {
      res.status(400).json({ error: "Missing image" });
    }
  });
  app.delete("/api/assets/gallery/:index", (req, res) => {
    const index = parseInt(req.params.index);
    if (!isNaN(index) && index >= 0 && index < galleryImages.length) {
      galleryImages.splice(index, 1);
      broadcast({ type: "ASSETS_UPDATE", data: { qrCode, galleryImages, mission, vision, fundStrayMessage, welcomeSubtitle, welcomeHeader, systemStatus, viewerDisplayName, bannerImage, logoImage, loginBackgroundImage, signupPrompt } });
      return res.json({ success: true });
    }
    res.status(400).json({ error: "Invalid index" });
  });

  app.post("/api/assets/image", (req, res) => {
    const { type, image } = req.body;
    if (type === "banner") bannerImage = image;
    else if (type === "logo") logoImage = image;
    else if (type === "loginBackground") loginBackgroundImage = image;
    else return res.status(400).json({ error: "Invalid type" });

    broadcast({ type: "ASSETS_UPDATE", data: { qrCode, galleryImages, mission, vision, fundStrayMessage, welcomeSubtitle, welcomeHeader, systemStatus, viewerDisplayName, bannerImage, logoImage, loginBackgroundImage, signupPrompt } });
    res.json({ success: true });
  });

  app.put("/api/assets/text", (req, res) => {
    const { type, value } = req.body;
    if (type === "mission") mission = value;
    else if (type === "vision") vision = value;
    else if (type === "fundStrayMessage") fundStrayMessage = value;
    else if (type === "welcomeSubtitle") welcomeSubtitle = value;
    else if (type === "welcomeHeader") welcomeHeader = value;
    else if (type === "systemStatus") systemStatus = value;
    else if (type === "viewerDisplayName") viewerDisplayName = value;
    else if (type === "signupPrompt") signupPrompt = value;
    else return res.status(400).json({ error: "Invalid type" });

    broadcast({ type: "ASSETS_UPDATE", data: { qrCode, galleryImages, mission, vision, fundStrayMessage, welcomeSubtitle, welcomeHeader, systemStatus, viewerDisplayName, bannerImage, logoImage, loginBackgroundImage, signupPrompt } });
    res.json({ success: true });
  });

  // Vite middleware...
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  // WebSocket Server
  const wss = new WebSocketServer({ server });

    wss.on("connection", (ws) => {
      console.log("Client connected");
      // Send current logs and assets on connection
      ws.send(JSON.stringify({ type: "INIT", data: logs }));
      ws.send(JSON.stringify({ type: "LOCATIONS_UPDATE", data: { locations, hopperLevels, locationCoords } }));
      ws.send(JSON.stringify({ type: "ASSETS_UPDATE", data: { qrCode, galleryImages, mission, vision, fundStrayMessage, welcomeSubtitle, welcomeHeader, systemStatus, viewerDisplayName, bannerImage, logoImage, loginBackgroundImage, signupPrompt } }));
  
      ws.on("close", () => console.log("Client disconnected"));
    });

  function broadcast(message: any) {
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify(message));
      }
    });
  }
}

startServer();
