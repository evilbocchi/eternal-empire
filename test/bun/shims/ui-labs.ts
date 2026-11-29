import { getService } from "../runtime/services";

const OriginalG: Record<string, unknown> = {};

export const Environment = {
    EnvGlobalInjectionKey: "UILabsEnvironment",
    GetEnvGlobalInjection: () => undefined,
    IsStory: () => false,
    Unmount: () => undefined,
    Reload: () => undefined,
    CreateSnapshot: () => undefined,
    SetStoryHolder: () => undefined,
    GetJanitor: () => undefined,
    InputListener: undefined,
    get UserInput() {
        return getService("UserInputService");
    },
    EnvironmentUID: "bun",
    PreviewUID: "bun",
    OriginalG,
    PluginWidget: undefined,
    Plugin: undefined,
};

const passthrough = (...args: unknown[]) => args[args.length - 1];

export const CreateReactStory = passthrough;
export const CreateRoactStory = passthrough;
export const CreateVideStory = passthrough;
export const CreateFusionStory = passthrough;
export const CreateIrisStory = passthrough;
export const CreateGenericStory = passthrough;
export const InferProps = passthrough;
export const InferControls = passthrough;
export const Number = (def: unknown) => def;
export const String = (def: unknown) => def;
export const Boolean = (def: unknown) => def;
export const Color3 = (def: unknown) => def;
export const Choose = (options: unknown[], index = 0) => options[index];
export const EnumList = (options: Record<string, unknown>, key: string) => options[key];
export const Slider = (def: unknown) => def;
export const RGBA = (def: unknown) => def;
export const Object = (def: unknown) => def;
export const Ordered = (def: unknown) => def;
export const Datatype = new Proxy({}, { get: () => (def: unknown) => def });
