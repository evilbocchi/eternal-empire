local roblox = require("@lune/roblox")
local serde = require("@lune/serde")
local stdio = require("@lune/stdio")
local BrickColor = roblox.BrickColor

local out = {}
for i = 1, 1032 do
	local ok, bc = pcall(BrickColor.new, i)
	if ok and bc.Number == i then
		table.insert(out, { i, bc.Name, math.round(bc.r * 255), math.round(bc.g * 255), math.round(bc.b * 255) })
	end
end
stdio.write(serde.encode("json", out, false))
