import { getService } from "../runtime/services";

const names = [
    "AnalyticsService",
    "AssetService",
    "BadgeService",
    "Chat",
    "CollectionService",
    "ContentProvider",
    "ContextActionService",
    "DataStoreService",
    "Debris",
    "GroupService",
    "GuiService",
    "HttpService",
    "InsertService",
    "Lighting",
    "LocalizationService",
    "LogService",
    "MarketplaceService",
    "MemoryStoreService",
    "MessagingService",
    "PathfindingService",
    "PhysicsService",
    "Players",
    "PolicyService",
    "ProximityPromptService",
    "ReplicatedFirst",
    "ReplicatedStorage",
    "RunService",
    "ScriptContext",
    "ServerScriptService",
    "ServerStorage",
    "SocialService",
    "SoundService",
    "StarterGui",
    "StarterPack",
    "StarterPlayer",
    "Teams",
    "TeleportService",
    "TextChatService",
    "TextService",
    "TweenService",
    "UserInputService",
    "VRService",
    "VoiceChatService",
    "Workspace",
] as const;

const services: Record<string, unknown> = {};
for (const name of names) {
    Object.defineProperty(services, name, { get: () => getService(name), enumerable: true });
}

export const AnalyticsService = getService("AnalyticsService");
export const AssetService = getService("AssetService");
export const BadgeService = getService("BadgeService");
export const Chat = getService("Chat");
export const CollectionService = getService("CollectionService");
export const ContentProvider = getService("ContentProvider");
export const ContextActionService = getService("ContextActionService");
export const DataStoreService = getService("DataStoreService");
export const Debris = getService("Debris");
export const GroupService = getService("GroupService");
export const GuiService = getService("GuiService");
export const HttpService = getService("HttpService");
export const InsertService = getService("InsertService");
export const Lighting = getService("Lighting");
export const LocalizationService = getService("LocalizationService");
export const LogService = getService("LogService");
export const MarketplaceService = getService("MarketplaceService");
export const MemoryStoreService = getService("MemoryStoreService");
export const MessagingService = getService("MessagingService");
export const PathfindingService = getService("PathfindingService");
export const PhysicsService = getService("PhysicsService");
export const Players = getService("Players");
export const PolicyService = getService("PolicyService");
export const ProximityPromptService = getService("ProximityPromptService");
export const ReplicatedFirst = getService("ReplicatedFirst");
export const ReplicatedStorage = getService("ReplicatedStorage");
export const RunService = getService("RunService");
export const ScriptContext = getService("ScriptContext");
export const ServerScriptService = getService("ServerScriptService");
export const ServerStorage = getService("ServerStorage");
export const SocialService = getService("SocialService");
export const SoundService = getService("SoundService");
export const StarterGui = getService("StarterGui");
export const StarterPack = getService("StarterPack");
export const StarterPlayer = getService("StarterPlayer");
export const Teams = getService("Teams");
export const TeleportService = getService("TeleportService");
export const TextChatService = getService("TextChatService");
export const TextService = getService("TextService");
export const TweenService = getService("TweenService");
export const UserInputService = getService("UserInputService");
export const VRService = getService("VRService");
export const VoiceChatService = getService("VoiceChatService");
export const Workspace = getService("Workspace");

export default services;
