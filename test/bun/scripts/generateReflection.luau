local roblox = require("@lune/roblox")
local serde = require("@lune/serde")
local stdio = require("@lune/stdio")

local db = roblox.getReflectionDatabase()

local function round(n: number): number
	-- Defaults are stored as f32; trim float noise so JSON stays small.
	if n ~= n or n == math.huge or n == -math.huge then
		return n
	end
	local s = string.format("%.7g", n)
	return tonumber(s) :: number
end

local function encode(value: any): any
	local t = typeof(value)
	if t == "number" then
		if value ~= value then
			return { T = "nan" }
		elseif value == math.huge then
			return { T = "inf" }
		elseif value == -math.huge then
			return { T = "-inf" }
		end
		return value
	elseif t == "boolean" then
		return value
	elseif t == "string" then
		-- Binary strings (e.g. serialized blobs) cannot be represented in JSON.
		if utf8.len(value) == nil then
			return nil
		end
		return value
	elseif t == "EnumItem" then
		return { T = "EnumItem", E = tostring(value.EnumType), N = value.Name }
	elseif t == "Vector3" then
		return { T = t, V = { round(value.X), round(value.Y), round(value.Z) } }
	elseif t == "Vector2" then
		return { T = t, V = { round(value.X), round(value.Y) } }
	elseif t == "CFrame" then
		local c = { value:GetComponents() }
		for i, v in c do
			c[i] = round(v)
		end
		return { T = t, V = c }
	elseif t == "Color3" then
		return { T = t, V = { round(value.R), round(value.G), round(value.B) } }
	elseif t == "BrickColor" then
		return { T = t, V = value.Number }
	elseif t == "UDim" then
		return { T = t, V = { round(value.Scale), value.Offset } }
	elseif t == "UDim2" then
		return { T = t, V = { round(value.X.Scale), value.X.Offset, round(value.Y.Scale), value.Y.Offset } }
	elseif t == "NumberRange" then
		return { T = t, V = { round(value.Min), round(value.Max) } }
	elseif t == "Rect" then
		return { T = t, V = { round(value.Min.X), round(value.Min.Y), round(value.Max.X), round(value.Max.Y) } }
	elseif t == "NumberSequence" then
		local kps = {}
		for _, kp in value.Keypoints do
			table.insert(kps, { round(kp.Time), round(kp.Value), round(kp.Envelope) })
		end
		return { T = t, V = kps }
	elseif t == "ColorSequence" then
		local kps = {}
		for _, kp in value.Keypoints do
			table.insert(kps, { round(kp.Time), round(kp.Value.R), round(kp.Value.G), round(kp.Value.B) })
		end
		return { T = t, V = kps }
	elseif t == "PhysicalProperties" then
		return {
			T = t,
			V = {
				round(value.Density),
				round(value.Friction),
				round(value.Elasticity),
				round(value.FrictionWeight),
				round(value.ElasticityWeight),
			},
		}
	elseif t == "Font" then
		return { T = t, F = value.Family, W = value.Weight.Name, S = value.Style.Name }
	elseif t == "Faces" or t == "Axes" then
		return { T = t, S = tostring(value) }
	end
	return nil
end

local out = { classes = {}, enums = {} }

for _, className in db:GetClassNames() do
	local class = db:GetClass(className)
	local props = {}
	for name, prop in class.Properties do
		local tags = {}
		for _, tag in prop.Tags do
			table.insert(tags, tag)
		end
		props[name] = {
			type = prop.Datatype,
			scriptability = prop.Scriptability,
			tags = if #tags > 0 then tags else nil,
		}
	end
	local defaults = {}
	for name, value in class.DefaultProperties do
		local encoded = encode(value)
		if encoded ~= nil then
			defaults[name] = encoded
		end
	end
	local tags = {}
	for _, tag in class.Tags do
		table.insert(tags, tag)
	end
	out.classes[className] = {
		superclass = class.Superclass,
		tags = if #tags > 0 then tags else nil,
		properties = props,
		defaults = defaults,
	}
end

for _, enumName in db:GetEnumNames() do
	local enum = db:GetEnum(enumName)
	local items = {}
	for name, value in enum.Items do
		items[name] = value
	end
	out.enums[enumName] = items
end

stdio.write(serde.encode("json", out, false))
